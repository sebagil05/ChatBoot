import { parseBlocks, type Inline } from "@/lib/cohorte";

function InlineText({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((part, i) => {
        if (part.type === "strong") return <strong key={i}>{part.text}</strong>;
        if (part.type === "em") return <em key={i}>{part.text}</em>;
        if (part.type === "code") {
          return (
            <code key={i} className="rounded bg-muted px-1 py-0.5 text-[0.9em]">
              {part.text}
            </code>
          );
        }
        return <span key={i}>{part.text}</span>;
      })}
    </>
  );
}

/** Assistant answer rendered as clean paragraphs and lists, never raw asterisks. */
export function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-foreground">
      {parseBlocks(text).map((block, i) => {
        if (block.type === "p") {
          return (
            <p key={i}>
              <InlineText parts={block.inline} />
            </p>
          );
        }
        const List = block.type;
        return (
          <List
            key={i}
            className={`space-y-1 pl-5 ${block.type === "ul" ? "list-disc" : "list-decimal"}`}
          >
            {block.items.map((item, j) => (
              <li key={j}>
                <InlineText parts={item} />
              </li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
