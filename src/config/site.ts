export const site = {
  name: "JRYRENG",
  expanded: "Junior Year Engineering",
  contactEmail: "JRYRENG@gmail.com",
  /** Optional delivery endpoint (see api/contact.ts). Unset: the form falls back to opening the user's email app. */
  contactEndpoint: (import.meta.env.VITE_CONTACT_ENDPOINT as string | undefined) || "",
};
