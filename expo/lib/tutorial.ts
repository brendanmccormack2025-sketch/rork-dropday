/** The "How Tryal works" tutorial: shown once after sign-up (and to existing accounts once), and from Settings. Pure data. */
export const tutorialKey = (userId: string) => `tutorial_seen:${userId}`;

export type TutorialPage = { icon: "users" | "eye" | "climb" | "shield" | "scissors" | "video"; title: string; body: string };

export const TUTORIAL_PAGES: TutorialPage[] = [
  { icon: "users", title: "No followers. No head start.", body: "Every post starts from zero and goes to strangers first. Your content decides how far it goes." },
  { icon: "eye", title: "Strangers decide", body: "Strangers watch, like and react. If enough of them like it, your post survives. If not, it's deleted quietly. Nobody is told." },
  { icon: "climb", title: "Survive and climb", body: "A post that survives climbs in rounds: 500 people, then 5,000, then more. Your wins stay on your profile." },
  { icon: "shield", title: "People you know stay out", body: "Your contacts and friends never judge your posts. Turn on \"Let strangers decide\" and they won't even see them." },
  { icon: "scissors", title: "Edit in seconds", body: "Keep your video as it is, let the AI cut pauses and add captions, or pick the edits yourself. Then add text, Reels-style." },
  { icon: "video", title: "React with video", body: "There are no comments. Reply to any post with a video reaction. See how your posts did in Settings, under Analytics." },
];
