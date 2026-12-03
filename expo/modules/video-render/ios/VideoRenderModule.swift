import AVFoundation
import CoreText
import QuartzCore
import ExpoModulesCore
import UIKit

// Length of the audio fade at every seam (seconds): 10 ms out of the clip that
// ends plus 10 ms into the clip that starts, so a seam never clicks.
private let seamFadeSeconds: Double = 0.010

// Extra zoom for "punch in" on every second segment.
private let punchInScale: CGFloat = 1.08

// Overlays never fade faster than this (seconds), so keyframe times stay distinct.
private let minOverlayFadeSeconds: Double = 0.016

private let renderFPS: Int32 = 30

struct RenderFailure {
  let code: String
  let reason: String
}

final class RenderException: GenericException<RenderFailure>, @unchecked Sendable {
  override var code: String { param.code }
  override var reason: String { param.reason }
}

private func fail(_ code: String, _ reason: String) -> RenderException {
  return RenderException(RenderFailure(code: code, reason: reason))
}

// One render at a time; also lets cancelRender reach the running export.
private final class RenderState {
  static let shared = RenderState()
  private let lock = NSLock()
  private var busy = false
  private var cancelled = false
  private var session: AVAssetExportSession?

  func begin() -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if busy { return false }
    busy = true
    cancelled = false
    return true
  }

  func end() {
    lock.lock()
    busy = false
    session = nil
    lock.unlock()
  }

  var isCancelled: Bool {
    lock.lock()
    defer { lock.unlock() }
    return cancelled
  }

  func setSession(_ s: AVAssetExportSession) {
    lock.lock()
    session = s
    let alreadyCancelled = cancelled
    lock.unlock()
    if alreadyCancelled { s.cancelExport() }
  }

  func cancel() {
    lock.lock()
    cancelled = true
    let s = session
    lock.unlock()
    s?.cancelExport()
  }
}

// MARK: - Bundled fonts

// The PostScript names of the fonts the app bundles for text (the editor's fonts). UIFont(name:) finds them once their
// files are registered; the expo-font plugin lists them in the app (UIAppFonts), and this registers any that are in the
// bundle but not yet known, so a render never depends on the order things start in.
private let bundledFontNames: [String] = [
  "TikTokSans-Bold", "TikTokSans-SemiBold", "Anton-Regular", "ArchivoBlack-Regular", "Montserrat-Bold", "Montserrat-ExtraBold",
  "Poppins-SemiBold", "PermanentMarker-Regular", "Caveat-Bold", "DMSerifDisplay-Regular", "SpaceGrotesk-Bold",
]

private let registerBundledFontsOnce: Void = {
  let bundle = Bundle.main
  var urls: [URL] = []
  for ext in ["ttf", "otf"] {
    urls.append(contentsOf: bundle.urls(forResourcesWithExtension: ext, subdirectory: nil) ?? [])
  }
  for url in urls {
    var error: Unmanaged<CFError>?
    // A font that is already registered answers with an error; that is fine.
    _ = CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error)
  }
}()

private func ensureBundledFonts() {
  _ = registerBundledFontsOnce
}

/// The bundled fonts this build can really draw (registered and openable by name).
private func availableBundledFontNames() -> [String] {
  ensureBundledFonts()
  return bundledFontNames.filter { UIFont(name: $0, size: 12) != nil }
}

public class VideoRenderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VideoRender")

    // Build capabilities the JS checks: captions can use a font by PostScript name (style "fontName").
    // supportsTextBox: the caption box (separate padding across/down and a fixed line height: style
    // "backgroundPaddingX/Y", "lineHeight").
    // supportsLineBackgrounds: a caption with several lines gets a background per line (style "lineBackground").
    // Build 1.0.5:
    // supportsTextOverlays: Text-button overlays are burned in (type "text" with a complete styleSpec: the overlay's own
    // centre "xCenter"/"yCenter", "rotation", font, outline, text shadow and per-line background).
    // supportsTextOutline: styleSpec "outlineColor" / "outlineWidth" draw a real outline under the letters.
    // supportedFontNames: the PostScript names of the bundled fonts this build can draw.
    Constants {
      [
        "supportsCaptionFont": true, "supportsTextBox": true, "supportsLineBackgrounds": true, "supportsTimingProbe": true,
        "supportsTextOverlays": true, "supportsTextOutline": true, "supportedFontNames": availableBundledFontNames(),
      ]
    }

    Events("onProgress")

    Function("cancelRender") {
      RenderState.shared.cancel()
    }

    // Build 1.0.4 (supportsTimingProbe): where a file's video and audio tracks start and how long they are, in
    // movie time (the clock the player and the loudness analysis share). Resolves
    // { durationMs, videoStartMs, videoDurationMs, audioStartMs, audioDurationMs }; a missing track is -1.
    AsyncFunction("probeTimingAsync") { (uri: String) -> [String: Any] in
      return try probeTiming(uri: uri)
    }
    .runOnQueue(DispatchQueue.global(qos: .userInitiated))

    // Resolves { uri, durationMs, sizeBytes }; rejects with an ERR_RENDER_* code.
    AsyncFunction("renderAsync") { (json: String, options: [String: Any]?, promise: Promise) in
      guard RenderState.shared.begin() else {
        promise.reject(fail("ERR_RENDER_BUSY", "A render is already running"))
        return
      }
      Task.detached(priority: .userInitiated) { [weak self] in
        defer { RenderState.shared.end() }
        do {
          let result = try await render(json: json, options: options ?? [:]) { progress in
            self?.sendEvent("onProgress", ["progress": progress])
          }
          promise.resolve(result)
        } catch let e as Exception {
          promise.reject(e)
        } catch {
          promise.reject(fail("ERR_RENDER_FAILED", error.localizedDescription))
        }
      }
    }
  }
}

// MARK: - Timing

/// Insert the part of `range` (the clip's clock) that `source` really has, at the matching place after `cursor`.
private func insertAligned(
  _ dest: AVMutableCompositionTrack,
  from source: AVAssetTrack,
  range: CMTimeRange,
  at cursor: CMTime
) throws {
  let usable = range.intersection(source.timeRange)
  if usable.isEmpty || usable.duration <= .zero { return }
  let lead = CMTimeSubtract(usable.start, range.start)
  try dest.insertTimeRange(usable, of: source, at: CMTimeAdd(cursor, lead))
}

private func probeTiming(uri: String) throws -> [String: Any] {
  let trimmed = uri.trimmingCharacters(in: .whitespacesAndNewlines)
  let url = trimmed.hasPrefix("/") ? URL(fileURLWithPath: trimmed) : URL(string: trimmed)
  guard let url = url, url.isFileURL, FileManager.default.fileExists(atPath: url.path) else {
    throw fail("ERR_PROBE_FILE_NOT_FOUND", "File not found: \(trimmed)")
  }
  let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
  func ms(_ t: CMTime) -> Int {
    let v = CMTimeGetSeconds(t)
    return v.isFinite ? Int((v * 1000).rounded()) : -1
  }
  let video = asset.tracks(withMediaType: .video).first
  let audio = asset.tracks(withMediaType: .audio).first
  return [
    "durationMs": ms(asset.duration),
    "videoStartMs": video.map { ms($0.timeRange.start) } ?? -1,
    "videoDurationMs": video.map { ms($0.timeRange.duration) } ?? -1,
    "audioStartMs": audio.map { ms($0.timeRange.start) } ?? -1,
    "audioDurationMs": audio.map { ms($0.timeRange.duration) } ?? -1,
    // How many separate pieces each track is made of (a merge of four clips has four of each).
    "videoSegments": video.map { $0.segments.filter { !$0.isEmpty }.count } ?? -1,
    "audioSegments": audio.map { $0.segments.filter { !$0.isEmpty }.count } ?? -1,
  ]
}

// MARK: - Input

private struct ClipSpec {
  let url: URL
  let startMs: Double
  let endMs: Double
}

private struct OverlaySpec {
  let kind: String
  let text: String
  let style: [String: Any]
  let startMs: Double?
  let endMs: Double?
  let url: URL?
  let volume: Float
  let x: Double?
  let y: Double?
  let width: Double?
}

private struct RenderSettings {
  var width: CGFloat = 1080
  var height: CGFloat = 1920
  var fill = true
  var bitrate: Double = 8_000_000
  var punchIn = false
  // A 20 ms dip in the audio at every join. A plain concatenation (merge) turns it off.
  var seamFades = true
}

private func number(_ v: Any?) -> Double? {
  if let n = v as? NSNumber { return n.doubleValue }
  return nil
}

private func fileURL(from uri: String) throws -> URL {
  let trimmed = uri.trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.isEmpty {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "empty uri")
  }
  if trimmed.hasPrefix("/") {
    return URL(fileURLWithPath: trimmed)
  }
  guard let url = URL(string: trimmed), url.isFileURL else {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "uri must be a local file:// URL or absolute path: \(trimmed)")
  }
  return url
}

private func parseSettings(_ options: [String: Any]) -> RenderSettings {
  var s = RenderSettings()
  func even(_ v: Double) -> CGFloat { CGFloat(max(2, Int(v.rounded()) / 2 * 2)) }
  if let w = number(options["width"]), w >= 2 { s.width = even(w) }
  if let h = number(options["height"]), h >= 2 { s.height = even(h) }
  if let r = options["reframe"] as? String { s.fill = r != "fit" }
  if let b = number(options["bitrate"]), b >= 100_000 { s.bitrate = b }
  if let p = options["punchIn"] as? Bool { s.punchIn = p }
  if let f = options["seamFades"] as? Bool { s.seamFades = f }
  return s
}

private func parseInstructions(_ json: String) throws -> (clips: [ClipSpec], overlays: [OverlaySpec]) {
  guard let data = json.data(using: .utf8),
        let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "instructions are not valid JSON")
  }
  guard number(root["version"]) == 1 else {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "unsupported instructions version")
  }
  guard let rawClips = root["clips"] as? [[String: Any]], !rawClips.isEmpty else {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "no clips")
  }

  var clips: [ClipSpec] = []
  for c in rawClips {
    guard let uri = c["uri"] as? String,
          let start = number(c["trimStartMs"]),
          let end = number(c["trimEndMs"]) else {
      throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "clip needs uri, trimStartMs and trimEndMs")
    }
    clips.append(ClipSpec(url: try fileURL(from: uri), startMs: start, endMs: end))
  }

  var overlays: [OverlaySpec] = []
  for o in (root["overlays"] as? [[String: Any]]) ?? [] {
    guard let kind = o["kind"] as? String else { continue }
    var url: URL? = nil
    if let uri = o["uri"] as? String { url = try fileURL(from: uri) }
    overlays.append(OverlaySpec(
      kind: kind,
      text: (o["text"] as? String) ?? "",
      style: (o["styleSpec"] as? [String: Any]) ?? [:],
      startMs: number(o["startMs"]),
      endMs: number(o["endMs"]),
      url: url,
      volume: Float(number(o["volume"]) ?? 1),
      x: number(o["x"]),
      y: number(o["y"]),
      width: number(o["width"])
    ))
  }
  return (clips, overlays)
}

// MARK: - Overlay drawing

private func color(_ hex: String?, fallback: UIColor) -> UIColor {
  guard var h = hex?.trimmingCharacters(in: .whitespaces), h.hasPrefix("#") else { return fallback }
  h.removeFirst()
  guard h.count == 6 || h.count == 8, let v = UInt64(h, radix: 16) else { return fallback }
  if h.count == 6 {
    return UIColor(
      red: CGFloat((v >> 16) & 0xFF) / 255,
      green: CGFloat((v >> 8) & 0xFF) / 255,
      blue: CGFloat(v & 0xFF) / 255,
      alpha: 1
    )
  }
  return UIColor(
    red: CGFloat((v >> 24) & 0xFF) / 255,
    green: CGFloat((v >> 16) & 0xFF) / 255,
    blue: CGFloat((v >> 8) & 0xFF) / 255,
    alpha: CGFloat(v & 0xFF) / 255
  )
}

private func fontWeight(_ name: String?) -> UIFont.Weight {
  switch name {
  case "regular": return .regular
  case "medium": return .medium
  case "semibold": return .semibold
  case "heavy": return .heavy
  case "black": return .black
  default: return .bold
  }
}

// Opacity 0 -> 1 -> 0 over the overlay's window, on the composition timeline.
private func visibilityAnimation(
  totalSeconds: Double,
  startSeconds: Double,
  endSeconds: Double,
  fadeInSeconds: Double,
  fadeOutSeconds: Double
) -> CAKeyframeAnimation {
  let fadeIn = max(minOverlayFadeSeconds, fadeInSeconds)
  let fadeOut = max(minOverlayFadeSeconds, fadeOutSeconds)
  let start = min(max(0, startSeconds), totalSeconds)
  let end = min(max(start, endSeconds), totalSeconds)
  let fullIn = min(start + fadeIn, end)
  let fullOut = max(end - fadeOut, fullIn)

  let raw = [0, start, fullIn, fullOut, end, totalSeconds]
  var times: [NSNumber] = []
  var previous = 0.0
  for t in raw {
    let n = min(1, max(previous, t / totalSeconds))
    times.append(NSNumber(value: n))
    previous = n
  }
  times[0] = 0
  times[times.count - 1] = 1

  let animation = CAKeyframeAnimation(keyPath: "opacity")
  animation.values = [0.0, 0.0, 1.0, 1.0, 0.0, 0.0]
  animation.keyTimes = times
  animation.calculationMode = .linear
  animation.duration = totalSeconds
  animation.beginTime = AVCoreAnimationBeginTimeAtZero
  animation.fillMode = .both
  animation.isRemovedOnCompletion = false
  return animation
}

// Shown from start to end with no fade at all: a discrete animation holds each value
// until the next key time, so the overlay appears and disappears on exactly those frames.
private func hardCutAnimation(
  totalSeconds: Double,
  startSeconds: Double,
  endSeconds: Double
) -> CAKeyframeAnimation? {
  let start = min(max(0, startSeconds), totalSeconds)
  let end = min(max(start, endSeconds), totalSeconds)
  // A discrete animation needs one MORE key time than values (each value holds from its key time to the
  // next; the last key time is 1.0). With equal counts Core Animation ignores the key times and the
  // overlay never hides.
  var times: [NSNumber] = [0]
  var values: [Double] = []
  if start > 0 {
    values.append(0)
    times.append(NSNumber(value: start / totalSeconds))
  }
  values.append(1)
  if end < totalSeconds {
    times.append(NSNumber(value: end / totalSeconds))
    values.append(0)
  }
  times.append(1)
  // Visible for the whole video: no animation needed.
  if values.count == 1 { return nil }
  let animation = CAKeyframeAnimation(keyPath: "opacity")
  animation.values = values
  animation.keyTimes = times
  animation.calculationMode = .discrete
  animation.duration = totalSeconds
  animation.beginTime = AVCoreAnimationBeginTimeAtZero
  animation.fillMode = .both
  animation.isRemovedOnCompletion = false
  return animation
}

private func addTimed(
  _ layer: CALayer,
  overlay: OverlaySpec,
  totalSeconds: Double
) {
  let start = (overlay.startMs ?? 0) / 1000
  let end = (overlay.endMs ?? (totalSeconds * 1000)) / 1000
  // Both fades given as exactly 0: a true hard cut. A missing fade keeps the default.
  if let fadeInMs = number(overlay.style["fadeInMs"]),
     let fadeOutMs = number(overlay.style["fadeOutMs"]),
     fadeInMs == 0, fadeOutMs == 0 {
    if let animation = hardCutAnimation(totalSeconds: totalSeconds, startSeconds: start, endSeconds: end) {
      layer.opacity = 0
      layer.add(animation, forKey: "visibility")
    } else {
      layer.opacity = 1
    }
    return
  }
  let fadeIn = (number(overlay.style["fadeInMs"]) ?? 0) / 1000
  let fadeOut = (number(overlay.style["fadeOutMs"]) ?? 0) / 1000
  layer.opacity = 0
  layer.add(
    visibilityAnimation(
      totalSeconds: totalSeconds,
      startSeconds: start,
      endSeconds: end,
      fadeInSeconds: fadeIn,
      fadeOutSeconds: fadeOut
    ),
    forKey: "visibility"
  )
}

// Core Animation in AVVideoCompositionCoreAnimationTool has its origin at the
// bottom left; yFromTop (0 top ... 1 bottom) is converted here.
private func makeTextOverlay(_ overlay: OverlaySpec, size: CGSize) -> CALayer {
  ensureBundledFonts()
  let scale = size.width / 1080
  let style = overlay.style
  let fontSize = CGFloat(number(style["fontSize"]) ?? 56) * scale
  let weight = fontWeight(style["fontWeight"] as? String)
  let textColor = color(style["color"] as? String, fallback: .white)
  // Build 1.0.4: separate across/down padding and one fixed line height (a multiple of the font size).
  // Without these keys the layout is exactly what older builds drew.
  let padX = CGFloat(number(style["backgroundPaddingX"]) ?? number(style["backgroundPadding"]) ?? 0) * scale
  let padY = CGFloat(number(style["backgroundPaddingY"]) ?? number(style["backgroundPadding"]) ?? 0) * scale
  let lineHeightEm = number(style["lineHeight"]).map { CGFloat($0) }
  let maxWidth = size.width * CGFloat(number(style["maxWidth"]) ?? 0.86)
  let yFromTop = CGFloat(number(style["yCenter"]) ?? 0.75)
  let text = (style["uppercase"] as? Bool) == true ? overlay.text.uppercased() : overlay.text
  // An iOS font by PostScript name; the system font at the weight when there is none or it is unavailable.
  let font: UIFont = (style["fontName"] as? String).flatMap { UIFont(name: $0, size: fontSize) }
    ?? UIFont.systemFont(ofSize: fontSize, weight: weight)

  let paragraph = NSMutableParagraphStyle()
  paragraph.alignment = .center
  paragraph.lineBreakMode = .byWordWrapping
  var attributes: [NSAttributedString.Key: Any] = [
    .font: font,
    .foregroundColor: textColor,
    .kern: CGFloat(number(style["letterSpacing"]) ?? 0) * scale,
    .paragraphStyle: paragraph,
  ]
  // A fixed line height: a line with an emoji (whose font is taller) is no taller than any other line, so the
  // box is lines x lineHeight and the text is centred in each line by raising the baseline by half the spare space.
  var fixedLineHeight: CGFloat?
  if let em = lineHeightEm {
    let lineHeight = fontSize * em
    paragraph.minimumLineHeight = lineHeight
    paragraph.maximumLineHeight = lineHeight
    attributes[.baselineOffset] = (lineHeight - font.lineHeight) / 2
    fixedLineHeight = lineHeight
  }
  let attributed = NSAttributedString(string: text, attributes: attributes)
  let bounds = attributed.boundingRect(
    with: CGSize(width: maxWidth - 2 * padX, height: .greatestFiniteMagnitude),
    options: [.usesLineFragmentOrigin, .usesFontLeading],
    context: nil
  )
  let textWidth = ceil(bounds.width) + 2
  // With a fixed line height the height is the line count times it (measured, never from font metrics).
  let textHeight: CGFloat
  if let fixed = fixedLineHeight {
    textHeight = (bounds.height / fixed).rounded() * fixed
  } else {
    textHeight = ceil(bounds.height) + 2
  }

  let container = CALayer()
  container.bounds = CGRect(x: 0, y: 0, width: textWidth + 2 * padX, height: textHeight + 2 * padY)
  // Build 1.0.5: the overlay's own horizontal centre (a fraction of the width, default the middle) and a rotation in
  // degrees, clockwise as on screen. Without these keys the overlay is centred and upright, as older builds drew it.
  let xFrac = CGFloat(number(style["xCenter"]) ?? 0.5)
  container.position = CGPoint(x: size.width * xFrac, y: size.height * (1 - yFromTop))
  if let degrees = number(style["rotation"]), degrees != 0 {
    container.transform = CATransform3DMakeRotation(-CGFloat(degrees) * .pi / 180, 0, 0, 1)
  }
  let cornerRadius = CGFloat(number(style["cornerRadius"]) ?? 0) * scale
  if let bg = style["backgroundColor"] as? String {
    if (style["lineBackground"] as? Bool) == true {
      // Build 1.0.4 (supportsLineBackgrounds): a rounded background per line, as wide as that line, joined into one
      // outline. Without the key the background is one box as wide as the widest line (textWidth), as before.
      let widths = lineWidths(of: attributed, width: maxWidth - 2 * padX)
      let lineHeight = fixedLineHeight ?? (textHeight / CGFloat(max(1, widths.count)))
      if widths.count > 1 {
        let bgLayer = CAShapeLayer()
        bgLayer.frame = CGRect(x: 0, y: 0, width: textWidth + 2 * padX, height: textHeight + 2 * padY)
        let outline = lineBackgroundPath(widths: widths.map { $0 + 2 }, lineHeight: lineHeight, padX: padX, padY: padY, radius: cornerRadius,
                                         boxWidth: textWidth + 2 * padX)
        // The outline is built top-down; Core Animation here is bottom-up.
        var flip = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: textHeight + 2 * padY)
        bgLayer.path = outline.copy(using: &flip)
        bgLayer.fillColor = color(bg, fallback: .clear).cgColor
        container.addSublayer(bgLayer)
      } else {
        container.backgroundColor = color(bg, fallback: .clear).cgColor
        container.cornerRadius = cornerRadius
      }
    } else {
      container.backgroundColor = color(bg, fallback: .clear).cgColor
    }
  }
  if (style["lineBackground"] as? Bool) != true { container.cornerRadius = cornerRadius }
  // The caption shadow: one soft shadow behind everything (the box and the words), as in builds before 1.0.5.
  if (style["shadow"] as? Bool) == true {
    container.shadowColor = UIColor.black.cgColor
    container.shadowOpacity = 0.6
    container.shadowRadius = 4 * scale
    container.shadowOffset = CGSize(width: 0, height: -2 * scale)
  }

  // Build 1.0.5, a Text-button overlay: the shadow the editor draws, on the words (or on the outline when there is one),
  // never on the box. radius and offsetY are for a 1080-wide frame; offsetY is downward.
  let textShadow = style["textShadow"] as? [String: Any]
  func applyTextShadow(to layer: CALayer) {
    guard let sh = textShadow else { return }
    layer.shadowColor = color(sh["color"] as? String, fallback: .black).cgColor
    layer.shadowOpacity = Float(number(sh["opacity"]) ?? 0.6)
    layer.shadowRadius = CGFloat(number(sh["radius"]) ?? 4) * scale
    layer.shadowOffset = CGSize(width: 0, height: -CGFloat(number(sh["offsetY"]) ?? 0) * scale)
  }

  let outlineReach = CGFloat(number(style["outlineWidth"]) ?? 0) * scale
  if outlineReach > 0 {
    // A real outline: the words are drawn as an image (UIKit draws the stroke), the stroke under the fill, so the
    // letters keep their full shape and the outline reaches `outlineReach` beyond them, as in the editor.
    let outlineColor = color(style["outlineColor"] as? String, fallback: .black)
    let margin = ceil(outlineReach) + 3
    let canvas = CGSize(width: textWidth + 2 * margin, height: textHeight + 2 * margin)
    let image = outlinedTextImage(
      attributed: attributed, textSize: CGSize(width: textWidth, height: textHeight), margin: margin,
      reach: outlineReach, fontSize: fontSize, outlineColor: outlineColor
    )
    let imageLayer = CALayer()
    imageLayer.contents = image.cgImage
    imageLayer.contentsScale = image.scale
    imageLayer.frame = CGRect(x: padX - margin, y: padY - margin, width: canvas.width, height: canvas.height)
    applyTextShadow(to: imageLayer)
    container.addSublayer(imageLayer)
    return container
  }

  let textLayer = CATextLayer()
  textLayer.string = attributed
  textLayer.isWrapped = true
  textLayer.alignmentMode = .center
  textLayer.contentsScale = 2
  textLayer.frame = CGRect(x: padX, y: padY, width: textWidth, height: textHeight)
  applyTextShadow(to: textLayer)
  container.addSublayer(textLayer)
  return container
}

/// The width of each laid-out line of `attributed` when wrapped at `width` (TextKit, no padding).
private func lineWidths(of attributed: NSAttributedString, width: CGFloat) -> [CGFloat] {
  let storage = NSTextStorage(attributedString: attributed)
  let layout = NSLayoutManager()
  let textContainer = NSTextContainer(size: CGSize(width: width, height: .greatestFiniteMagnitude))
  textContainer.lineFragmentPadding = 0
  layout.addTextContainer(textContainer)
  storage.addLayoutManager(layout)
  var widths: [CGFloat] = []
  layout.enumerateLineFragments(forGlyphRange: layout.glyphRange(for: textContainer)) { _, usedRect, _, _, _ in
    widths.append(ceil(usedRect.width))
  }
  return widths
}

/// The words with a real outline, as an image: an outline layer (the stroke only, `reach` points beyond the letters) under
/// a fill layer, drawn by UIKit with the same paragraph style the text was measured with, so the lines break where the
/// editor's break. The image is `margin` larger than the text on every side to hold the outline.
private func outlinedTextImage(
  attributed: NSAttributedString,
  textSize: CGSize,
  margin: CGFloat,
  reach: CGFloat,
  fontSize: CGFloat,
  outlineColor: UIColor
) -> UIImage {
  let canvas = CGSize(width: textSize.width + 2 * margin, height: textSize.height + 2 * margin)
  let format = UIGraphicsImageRendererFormat()
  format.scale = 2
  format.opaque = false
  let renderer = UIGraphicsImageRenderer(size: canvas, format: format)
  let drawRect = CGRect(x: margin, y: margin, width: textSize.width, height: textSize.height)
  let options: NSStringDrawingOptions = [.usesLineFragmentOrigin, .usesFontLeading]
  return renderer.image { context in
    let cg = context.cgContext
    cg.setLineJoin(.round)
    cg.setLineCap(.round)
    // The stroke is centred on the letter's edge, so the outline layer is twice the reach wide; as a percentage of the
    // font size (a positive value strokes without filling).
    let strokeLayer = NSMutableAttributedString(attributedString: attributed)
    let whole = NSRange(location: 0, length: strokeLayer.length)
    strokeLayer.addAttribute(.strokeColor, value: outlineColor, range: whole)
    strokeLayer.addAttribute(.strokeWidth, value: (2 * reach / max(1, fontSize)) * 100, range: whole)
    strokeLayer.draw(with: drawRect, options: options, context: nil)
    attributed.draw(with: drawRect, options: options, context: nil)
  }
}

/// One outline for lines stacked touching and centred: every line is its own width plus padding, with rounded
/// corners and rounded joins where a line is wider or narrower than the next. Built top-down (y grows downward);
/// the same shape lib/lineBackground.ts draws in the editor.
private func lineBackgroundPath(widths: [CGFloat], lineHeight: CGFloat, padX: CGFloat, padY: CGFloat, radius: CGFloat, boxWidth: CGFloat) -> CGPath {
  let n = widths.count
  let half = widths.map { ($0 + 2 * padX) / 2 }
  let cx = boxWidth / 2
  let height = CGFloat(n) * lineHeight + 2 * padY
  var ys: [CGFloat] = [0]
  for i in 1..<n { ys.append(padY + CGFloat(i) * lineHeight) }
  ys.append(height)
  func lineH(_ i: Int) -> CGFloat { ys[i + 1] - ys[i] }

  // Right side from the top centre down; each step is (end point, optional quad control point for a rounded corner).
  var steps: [(CGPoint, CGPoint?)] = []
  let r0 = min(radius, half[0], lineH(0))
  steps.append((CGPoint(x: cx + half[0] - r0, y: 0), nil))
  steps.append((CGPoint(x: cx + half[0], y: r0), CGPoint(x: cx + half[0], y: 0)))
  for i in 0..<(n - 1) {
    let yb = ys[i + 1]
    let d = half[i + 1] - half[i]
    if abs(d) < 0.5 {
      steps.append((CGPoint(x: cx + half[i + 1], y: yb), nil))
      continue
    }
    let rc = min(radius, abs(d) / 2, lineH(i) / 2, lineH(i + 1) / 2)
    if d < 0 {
      steps.append((CGPoint(x: cx + half[i], y: yb - rc), nil))
      steps.append((CGPoint(x: cx + half[i] - rc, y: yb), CGPoint(x: cx + half[i], y: yb)))
      steps.append((CGPoint(x: cx + half[i + 1] + rc, y: yb), nil))
      steps.append((CGPoint(x: cx + half[i + 1], y: yb + rc), CGPoint(x: cx + half[i + 1], y: yb)))
    } else {
      steps.append((CGPoint(x: cx + half[i], y: yb - rc), nil))
      steps.append((CGPoint(x: cx + half[i] + rc, y: yb), CGPoint(x: cx + half[i], y: yb)))
      steps.append((CGPoint(x: cx + half[i + 1] - rc, y: yb), nil))
      steps.append((CGPoint(x: cx + half[i + 1], y: yb + rc), CGPoint(x: cx + half[i + 1], y: yb)))
    }
  }
  let rn = min(radius, half[n - 1], lineH(n - 1))
  steps.append((CGPoint(x: cx + half[n - 1], y: height - rn), nil))
  steps.append((CGPoint(x: cx + half[n - 1] - rn, y: height), CGPoint(x: cx + half[n - 1], y: height)))
  steps.append((CGPoint(x: cx, y: height), nil))

  let path = UIBezierPath()
  path.move(to: CGPoint(x: cx, y: 0))
  for step in steps {
    if let control = step.1 { path.addQuadCurve(to: step.0, controlPoint: control) } else { path.addLine(to: step.0) }
  }
  // Back up the left side: the same steps in reverse, mirrored.
  var starts: [CGPoint] = [CGPoint(x: cx, y: 0)]
  for step in steps { starts.append(step.0) }
  func mirror(_ p: CGPoint) -> CGPoint { CGPoint(x: 2 * cx - p.x, y: p.y) }
  for i in stride(from: steps.count - 1, through: 0, by: -1) {
    let target = mirror(starts[i])
    if let control = steps[i].1 { path.addQuadCurve(to: target, controlPoint: mirror(control)) } else { path.addLine(to: target) }
  }
  path.close()
  return path.cgPath
}

private func makeImageOverlay(_ overlay: OverlaySpec, size: CGSize) -> CALayer? {
  guard let url = overlay.url,
        let image = UIImage(contentsOfFile: url.path),
        let cgImage = image.cgImage,
        image.size.width > 0 else { return nil }
  let width = size.width * CGFloat(overlay.width ?? 0.3)
  let height = width * image.size.height / image.size.width
  let layer = CALayer()
  layer.contents = cgImage
  layer.contentsGravity = .resizeAspect
  layer.bounds = CGRect(x: 0, y: 0, width: width, height: height)
  layer.position = CGPoint(
    x: size.width * CGFloat(overlay.x ?? 0.5),
    y: size.height * (1 - CGFloat(overlay.y ?? 0.15))
  )
  return layer
}

// MARK: - Render

private struct Segment {
  let compStart: CMTime
  let duration: CMTime
  let naturalSize: CGSize
  let preferredTransform: CGAffineTransform
}

private func segmentTransform(_ seg: Segment, index: Int, settings: RenderSettings) -> CGAffineTransform {
  let w0 = settings.width
  let h0 = settings.height
  // Where the displayed (rotated) frame lands, then move it back to the origin.
  let rect = CGRect(origin: .zero, size: seg.naturalSize).applying(seg.preferredTransform)
  let w = abs(rect.width)
  let h = abs(rect.height)
  guard w > 0, h > 0 else { return seg.preferredTransform }

  var t = seg.preferredTransform.concatenating(CGAffineTransform(translationX: -rect.minX, y: -rect.minY))
  let s = settings.fill ? max(w0 / w, h0 / h) : min(w0 / w, h0 / h)
  t = t.concatenating(CGAffineTransform(scaleX: s, y: s))
  t = t.concatenating(CGAffineTransform(translationX: (w0 - w * s) / 2, y: (h0 - h * s) / 2))

  if settings.punchIn && index % 2 == 1 {
    t = t
      .concatenating(CGAffineTransform(translationX: -w0 / 2, y: -h0 / 2))
      .concatenating(CGAffineTransform(scaleX: punchInScale, y: punchInScale))
      .concatenating(CGAffineTransform(translationX: w0 / 2, y: h0 / 2))
  }
  return t
}

private func render(
  json: String,
  options: [String: Any],
  progress: @escaping @Sendable (Double) -> Void
) async throws -> [String: Any] {
  let settings = parseSettings(options)
  let (clips, overlays) = try parseInstructions(json)
  let renderSize = CGSize(width: settings.width, height: settings.height)

  // ── Composition: clips back to back, no gaps ──
  let composition = AVMutableComposition()
  guard let videoTrack = composition.addMutableTrack(
    withMediaType: .video,
    preferredTrackID: kCMPersistentTrackID_Invalid
  ) else {
    throw fail("ERR_RENDER_COMPOSITION_FAILED", "could not create video track")
  }
  var audioTrack: AVMutableCompositionTrack?
  var assets: [URL: AVURLAsset] = [:]
  var segments: [Segment] = []
  var partInfo: [[String: Any]] = []
  var cursor = CMTime.zero

  for clip in clips {
    let asset: AVURLAsset
    if let cached = assets[clip.url] {
      asset = cached
    } else {
      guard FileManager.default.fileExists(atPath: clip.url.path) else {
        throw fail("ERR_RENDER_FILE_NOT_FOUND", "File not found: \(clip.url.path)")
      }
      asset = AVURLAsset(url: clip.url)
      guard asset.isReadable else {
        throw fail("ERR_RENDER_READ_FAILED", "asset is not readable: \(clip.url.lastPathComponent)")
      }
      assets[clip.url] = asset
    }
    guard let sourceVideo = asset.tracks(withMediaType: .video).first else {
      throw fail("ERR_RENDER_NO_VIDEO", "no video track in \(clip.url.lastPathComponent)")
    }

    let start = CMTime(value: Int64(max(0, clip.startMs).rounded()), timescale: 1000)
    var end = CMTime(value: Int64(clip.endMs.rounded()), timescale: 1000)
    if end > asset.duration { end = asset.duration }
    // The picture stops where the video track stops (the movie can be longer than its video, e.g. when the audio is):
    // a part of the range with no video would leave a hole in the picture at the join with the next clip.
    if end > sourceVideo.timeRange.end { end = sourceVideo.timeRange.end }
    guard end > start else { continue }
    let range = CMTimeRange(start: start, end: end)

    var audioInsertedMs = 0
    var hadAudio = false
    do {
      // Each track goes in at its own place on the clip's clock: a track that starts late (audio often does) or
      // ends early keeps that offset instead of sliding to the start of the range, so audio and video stay in step.
      try insertAligned(videoTrack, from: sourceVideo, range: range, at: cursor)
      if let sourceAudio = asset.tracks(withMediaType: .audio).first {
        if audioTrack == nil {
          audioTrack = composition.addMutableTrack(
            withMediaType: .audio,
            preferredTrackID: kCMPersistentTrackID_Invalid
          )
        }
        if let audioTrack = audioTrack {
          try insertAligned(audioTrack, from: sourceAudio, range: range, at: cursor)
          hadAudio = true
          let usableAudio = range.intersection(sourceAudio.timeRange)
          audioInsertedMs = usableAudio.isEmpty ? 0 : Int((CMTimeGetSeconds(usableAudio.duration) * 1000).rounded())
        }
      }
    } catch {
      throw fail("ERR_RENDER_COMPOSITION_FAILED", error.localizedDescription)
    }

    let placed = Segment(
      compStart: cursor,
      duration: range.duration,
      naturalSize: sourceVideo.naturalSize,
      preferredTransform: sourceVideo.preferredTransform
    )
    // What was placed for this clip (for the merge's breadcrumb): its size, orientation, the matrix used, how much
    // picture and sound went in.
    let pt = sourceVideo.preferredTransform
    let applied = segmentTransform(placed, index: segments.count, settings: settings)
    let usableVideo = range.intersection(sourceVideo.timeRange)
    partInfo.append([
      "index": segments.count,
      "compStartMs": Int((CMTimeGetSeconds(cursor) * 1000).rounded()),
      "durationMs": Int((CMTimeGetSeconds(range.duration) * 1000).rounded()),
      "naturalWidth": Int(sourceVideo.naturalSize.width),
      "naturalHeight": Int(sourceVideo.naturalSize.height),
      "preferredTransform": [Double(pt.a), Double(pt.b), Double(pt.c), Double(pt.d), Double(pt.tx), Double(pt.ty)],
      "appliedTransform": [Double(applied.a), Double(applied.b), Double(applied.c), Double(applied.d), Double(applied.tx), Double(applied.ty)],
      "rotationDeg": Int((atan2(Double(pt.b), Double(pt.a)) * 180 / Double.pi).rounded()),
      "mirrored": (pt.a * pt.d - pt.b * pt.c) < 0,
      "hasAudio": hadAudio,
      "videoInsertedMs": usableVideo.isEmpty ? 0 : Int((CMTimeGetSeconds(usableVideo.duration) * 1000).rounded()),
      "audioInsertedMs": audioInsertedMs,
    ])
    segments.append(placed)
    cursor = CMTimeAdd(cursor, range.duration)
  }

  guard !segments.isEmpty else {
    throw fail("ERR_RENDER_BAD_INSTRUCTIONS", "every clip range is empty")
  }
  let totalDuration = composition.duration
  let totalSeconds = CMTimeGetSeconds(totalDuration)
  guard totalSeconds > 0 else {
    throw fail("ERR_RENDER_COMPOSITION_FAILED", "empty composition")
  }
  if RenderState.shared.isCancelled {
    throw fail("ERR_RENDER_CANCELLED", "render cancelled")
  }

  // ── Video: one instruction per clip (hard cuts), own transform per clip ──
  let videoComposition = AVMutableVideoComposition()
  videoComposition.renderSize = renderSize
  videoComposition.frameDuration = CMTime(value: 1, timescale: renderFPS)
  var instructions: [AVMutableVideoCompositionInstruction] = []
  for (i, seg) in segments.enumerated() {
    let instruction = AVMutableVideoCompositionInstruction()
    let isLast = i == segments.count - 1
    let end = isLast ? totalDuration : CMTimeAdd(seg.compStart, seg.duration)
    instruction.timeRange = CMTimeRange(start: seg.compStart, end: end)
    let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
    layer.setTransform(segmentTransform(seg, index: i, settings: settings), at: seg.compStart)
    instruction.layerInstructions = [layer]
    instructions.append(instruction)
  }
  videoComposition.instructions = instructions

  // ── Visual overlays: timed layers on top of the video ──
  var visual: [CALayer] = []
  for overlay in overlays {
    switch overlay.kind {
    case "text", "caption":
      if overlay.text.isEmpty { continue }
      let layer = makeTextOverlay(overlay, size: renderSize)
      addTimed(layer, overlay: overlay, totalSeconds: totalSeconds)
      visual.append(layer)
    case "image":
      if let layer = makeImageOverlay(overlay, size: renderSize) {
        addTimed(layer, overlay: overlay, totalSeconds: totalSeconds)
        visual.append(layer)
      }
    default:
      break
    }
  }
  if !visual.isEmpty {
    let parent = CALayer()
    parent.frame = CGRect(origin: .zero, size: renderSize)
    let videoLayer = CALayer()
    videoLayer.frame = parent.frame
    parent.addSublayer(videoLayer)
    for layer in visual { parent.addSublayer(layer) }
    videoComposition.animationTool = AVVideoCompositionCoreAnimationTool(
      postProcessingAsVideoLayer: videoLayer,
      in: parent
    )
  }

  // ── Audio: 20 ms seam fades on the clip audio, sound effects on their own tracks ──
  var audioParameters: [AVMutableAudioMixInputParameters] = []
  if let audioTrack = audioTrack {
    let params = AVMutableAudioMixInputParameters(track: audioTrack)
    let half = CMTime(seconds: seamFadeSeconds, preferredTimescale: 44100)
    for seg in segments.dropFirst() where settings.seamFades && CMTimeGetSeconds(seg.duration) > 4 * seamFadeSeconds {
      let seam = seg.compStart
      params.setVolumeRamp(
        fromStartVolume: 1, toEndVolume: 0,
        timeRange: CMTimeRange(start: CMTimeSubtract(seam, half), duration: half)
      )
      params.setVolumeRamp(
        fromStartVolume: 0, toEndVolume: 1,
        timeRange: CMTimeRange(start: seam, duration: half)
      )
    }
    audioParameters.append(params)
  }
  for overlay in overlays where overlay.kind == "sfx" {
    guard let url = overlay.url,
          FileManager.default.fileExists(atPath: url.path) else { continue }
    let sfxAsset = AVURLAsset(url: url)
    guard let source = sfxAsset.tracks(withMediaType: .audio).first,
          let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
    else { continue }
    let at = CMTime(seconds: max(0, (overlay.startMs ?? 0) / 1000), preferredTimescale: 1000)
    guard at < totalDuration else { continue }
    let length = min(sfxAsset.duration, CMTimeSubtract(totalDuration, at))
    do {
      try track.insertTimeRange(CMTimeRange(start: .zero, duration: length), of: source, at: at)
    } catch {
      continue
    }
    let params = AVMutableAudioMixInputParameters(track: track)
    params.setVolume(overlay.volume, at: .zero)
    audioParameters.append(params)
  }
  var audioMix: AVMutableAudioMix?
  if !audioParameters.isEmpty {
    let mix = AVMutableAudioMix()
    mix.inputParameters = audioParameters
    audioMix = mix
  }

  // ── Export ──
  let outputURL = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("render_\(UUID().uuidString).mp4")
  try? FileManager.default.removeItem(at: outputURL)

  // The preset picks the encoder quality; renderSize (above) is the real output
  // size. The bitrate option is advisory only: nothing here enforces it.
  let preset = settings.width <= 720 ? AVAssetExportPreset1280x720 : AVAssetExportPresetHighestQuality
  guard let session = AVAssetExportSession(asset: composition, presetName: preset) else {
    throw fail("ERR_RENDER_EXPORT_FAILED", "could not create export session")
  }
  session.outputURL = outputURL
  session.outputFileType = .mp4
  session.videoComposition = videoComposition
  session.audioMix = audioMix
  session.shouldOptimizeForNetworkUse = true
  RenderState.shared.setSession(session)

  let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .utility))
  timer.schedule(deadline: .now(), repeating: 0.1)
  timer.setEventHandler { progress(Double(session.progress)) }
  timer.resume()

  await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
    session.exportAsynchronously {
      continuation.resume()
    }
  }
  timer.cancel()

  switch session.status {
  case .completed:
    break
  case .cancelled:
    try? FileManager.default.removeItem(at: outputURL)
    throw fail("ERR_RENDER_CANCELLED", "render cancelled")
  default:
    try? FileManager.default.removeItem(at: outputURL)
    throw fail("ERR_RENDER_EXPORT_FAILED", session.error?.localizedDescription ?? "export failed")
  }
  progress(1)

  let attributes = try? FileManager.default.attributesOfItem(atPath: outputURL.path)
  let sizeBytes = (attributes?[.size] as? NSNumber)?.int64Value ?? 0
  guard sizeBytes > 0 else {
    try? FileManager.default.removeItem(at: outputURL)
    throw fail("ERR_RENDER_EXPORT_FAILED", "output file is empty")
  }

  // Check the file itself: it must have video and not be shorter than the edit.
  let outputAsset = AVURLAsset(url: outputURL)
  let outputSeconds = CMTimeGetSeconds(outputAsset.duration)
  if outputAsset.tracks(withMediaType: .video).isEmpty {
    try? FileManager.default.removeItem(at: outputURL)
    throw fail("ERR_RENDER_EMPTY_VIDEO", "the rendered file has no video track")
  }
  if !outputSeconds.isFinite || totalSeconds - outputSeconds > 0.150 {
    try? FileManager.default.removeItem(at: outputURL)
    throw fail(
      "ERR_RENDER_TRUNCATED",
      "rendered \(Int((outputSeconds.isFinite ? outputSeconds : 0) * 1000)) ms, expected \(Int(totalSeconds * 1000)) ms"
    )
  }

  return [
    "uri": outputURL.absoluteString,
    "durationMs": Int((totalSeconds * 1000).rounded()),
    "actualDurationMs": Int((outputSeconds * 1000).rounded()),
    "sizeBytes": sizeBytes,
    "parts": partInfo,
    "videoSegments": videoTrack.segments.filter { !$0.isEmpty }.count,
    "audioSegments": audioTrack?.segments.filter { !$0.isEmpty }.count ?? 0,
  ]
}
