import { cn } from "../../lib/utils";

// Shared native chat/receipt diff presentation; patch text is never interpreted as markup.
export function UnifiedDiffRows({ text }: { text: string }) {
 return (
			<div className="max-h-64 overflow-auto px-0 pt-1 pb-3 font-mono text-xs leading-[1.55]">
				{ text.split("\n").map((line, index) => {
					const kind = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "context";
					const marker = kind === "add" ? "+" : kind === "del" ? "-" : " ";
					const content = kind === "context" ? line : line.slice(1);
					return (
						<div
							key={`${index}-${line}`}
							data-tool-diff-row=""
							className={cn(
								"flex min-w-max whitespace-pre px-2.5",
								kind === "add" && "bg-success/10",
								kind === "del" && "bg-error/10",
							)}
						>
							<span
								aria-hidden="true"
								className={cn(
									"w-4 shrink-0 select-none text-center",
									kind === "add" && "text-success",
									kind === "del" && "text-error",
								)}
							>
								{marker}
							</span>
							<span className="whitespace-pre text-foreground">{content}</span>
						</div>
					);
				})}
			</div>
 );
}
