import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";

import { displayResultMarkdown } from "./cerg-markdown";

describe("sealed result Markdown presentation", () => {
  it("renders the exact host-encoded apostrophe as punctuation, not literal entity text", () => {
    const original = "The instrument&\\#x27;s output remains qualified.";
    const rendered = renderToStaticMarkup(
      createElement(
        ReactMarkdown,
        {
          skipHtml: true,
          remarkPlugins: [remarkGfm],
          rehypePlugins: [rehypeSanitize],
        },
        displayResultMarkdown(original),
      ),
    );
    expect(rendered).toContain("instrument&#x27;s");
    expect(rendered).not.toContain("&amp;#x27;");
  });

  it("does not decode any other HTML entity or unescape Markdown syntax", () => {
    const original = "&lt;script&gt; &amp; &\\#39; \\[link\\](url) \\*literal\\* &#x27;";
    expect(displayResultMarkdown(original)).toBe(original);
  });
});
