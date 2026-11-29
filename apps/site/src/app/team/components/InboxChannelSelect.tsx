"use client";
import { useRouter } from "next/navigation";
import type { Route } from "next";

export function InboxChannelSelect({
  choices,
  value,
}: {
  choices: Array<{ channel: string; label: string; href: string }>;
  value: string;
}) {
  const router = useRouter();
  return (
    <select
      aria-label="Conversation channel"
      value={value}
      onChange={(event) => {
        const choice = choices.find(
          (item) => item.channel === event.target.value,
        );
        if (choice) router.push(choice.href as Route, { scroll: false });
      }}
      className="min-h-11 max-w-24 rounded-lg border border-[color:var(--team-border)] bg-[color:var(--team-card)] px-2 text-sm text-[color:var(--team-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {choices.map((choice) => (
        <option key={choice.channel} value={choice.channel}>
          {choice.label}
        </option>
      ))}
    </select>
  );
}
