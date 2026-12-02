import { memo, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Highlight, themes } from "prism-react-renderer";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

interface CodeBlockProps {
  language: string;
  code: string;
}

const CodeBlock = memo(function CodeBlock({ language, code }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast.success("已复制到剪贴板");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("复制失败");
    }
  }

  const lang = (language || "text").toLowerCase().replace(/^language-/, "");

  return (
    <div className="group relative my-3 overflow-hidden rounded-lg border border-border/60 bg-[#111111]">
      <div className="flex items-center justify-between border-b border-border/40 bg-card/60 px-3.5 py-1.5 text-xs text-muted">
        <span className="font-mono text-[11px] text-muted/80">{lang}</span>
        <button
          type="button"
          onClick={copyCode}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted transition hover:bg-border/40 hover:text-foreground"
          title="复制代码"
        >
          {copied ? <Check className="size-3 text-emerald-400" /> : <Copy className="size-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <div className="max-h-[500px] overflow-auto p-3 text-[13px] font-mono leading-relaxed">
        <Highlight theme={themes.vsDark} code={code.trimEnd()} language={lang}>
          {({ className, style, tokens, getLineProps, getTokenProps }) => (
            <pre className={className} style={{ ...style, background: "transparent", margin: 0 }}>
              {tokens.map((line, i) => (
                <div key={i} {...getLineProps({ line })} className="table-row">
                  <span className="table-cell select-none pr-4 text-right text-[11px] text-muted/30">
                    {i + 1}
                  </span>
                  <span className="table-cell">
                    {line.map((token, key) => (
                      <span key={key} {...getTokenProps({ token })} />
                    ))}
                  </span>
                </div>
              ))}
            </pre>
          )}
        </Highlight>
      </div>
    </div>
  );
});

// Hoisted so ReactMarkdown receives stable identities: an inline object would
// force it to re-parse and re-highlight the whole message on every render.
const REMARK_PLUGINS = [remarkGfm];

const MARKDOWN_COMPONENTS: Components = {
  code({ node: _node, inline, className, children, ...props }: any) {
    const match = /language-(\w+)/.exec(className || "");
    const codeString = String(children || "").replace(/\n$/, "");
    if (!inline && (match || codeString.includes("\n"))) {
      return <CodeBlock language={match ? match[1] : ""} code={codeString} />;
    }
    return (
      <code
        className="rounded border border-border/40 bg-card px-1.5 py-0.5 font-mono text-[12px] text-emerald-400"
        {...props}
      >
        {children}
      </code>
    );
  },
  table({ children }) {
    return (
      <div className="my-3 overflow-x-auto rounded border border-border/50">
        <table className="w-full text-left text-xs">{children}</table>
      </div>
    );
  },
  thead({ children }) {
    return <thead className="border-b border-border/60 bg-card/50 text-muted">{children}</thead>;
  },
  th({ children }) {
    return <th className="px-3 py-2 font-medium">{children}</th>;
  },
  td({ children }) {
    return <td className="border-t border-border/30 px-3 py-2 text-foreground/80">{children}</td>;
  },
  blockquote({ children }) {
    return (
      <blockquote className="my-2 border-l-2 border-emerald-500/50 pl-3 italic text-muted">
        {children}
      </blockquote>
    );
  },
  ul({ children }) {
    return <ul className="my-2 list-disc pl-5 space-y-1">{children}</ul>;
  },
  ol({ children }) {
    return <ol className="my-2 list-decimal pl-5 space-y-1">{children}</ol>;
  },
  a({ href, children }) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="text-emerald-400 underline decoration-emerald-500/40 underline-offset-2 hover:decoration-emerald-400"
      >
        {children}
      </a>
    );
  },
  p({ children }) {
    return <p className="mb-2.5 last:mb-0 leading-relaxed">{children}</p>;
  },
};

export const MarkdownContent = memo(function MarkdownContent({ content }: { content: string }) {
  if (!content) return null;

  return (
    <div className="prose prose-invert max-w-none text-sm leading-relaxed text-foreground/90">
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {content}
      </ReactMarkdown>
    </div>
  );
});
