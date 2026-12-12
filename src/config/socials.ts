// Social links. An empty url means "not configured": it is hidden, never guessed.
export interface Social { id: string; label: string; url: string }

export const socials: Social[] = [
  { id: "youtube", label: "YouTube", url: "https://www.youtube.com/channel/UCVJKCtPLCGRzAD_T_bMwa5Q" },
  { id: "instagram", label: "Instagram", url: "https://www.instagram.com/jnryrengineering/" },
  { id: "tiktok", label: "TikTok", url: "https://www.tiktok.com/@junioryreng?lang=en" },
  { id: "discord", label: "Discord", url: "https://discord.gg/hwxcDuFvC" },
  { id: "github", label: "GitHub", url: "" },
];
