/** Repair only the sealed renderer's double-escaped apostrophe, for display. */
export function displayResultMarkdown(markdown: string): string {
  return markdown.replaceAll("&\\#x27;", "'");
}
