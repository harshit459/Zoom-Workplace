"use client";

import { useEffect, useState } from "react";
import { Disc3, FileText, MessageSquare, PenLine, Plus, Trash2, Users, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export type QuickHubTab = "recordings" | "summaries" | "notes" | "chat" | "contacts";

interface QuickNote {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

const NOTES_STORAGE_KEY = "velomeet_my_notes";

function loadNotes(): QuickNote[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(NOTES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as QuickNote[]) : [];
  } catch {
    return [];
  }
}

function saveNotes(notes: QuickNote[]): void {
  try {
    window.localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage failures
  }
}

const META: Record<
  QuickHubTab,
  {
    title: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeBg: string;
    badgeText: string;
  }
> = {
  recordings: {
    title: "Recordings",
    icon: Disc3,
    badgeBg: "bg-[#FEE2E2]",
    badgeText: "text-[#E02828]",
  },
  summaries: {
    title: "Summaries",
    icon: FileText,
    badgeBg: "bg-[#EEF2FF]",
    badgeText: "text-[#4F46E5]",
  },
  notes: {
    title: "My Notes",
    icon: PenLine,
    badgeBg: "bg-[#F3E8FF]",
    badgeText: "text-[#7C3AED]",
  },
  chat: {
    title: "Chat",
    icon: MessageSquare,
    badgeBg: "bg-[#EBF3FE]",
    badgeText: "text-[#0B5CFF]",
  },
  contacts: {
    title: "Contacts",
    icon: Users,
    badgeBg: "bg-[#ECFDF5]",
    badgeText: "text-[#16A34A]",
  },
};

export function QuickHubModal({
  tab,
  onClose,
}: {
  tab: QuickHubTab | null;
  onClose: () => void;
}) {
  const [notes, setNotes] = useState<QuickNote[]>([]);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");

  useEffect(() => {
    if (!tab) return;
    if (tab === "notes") {
      setNotes(loadNotes());
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tab, onClose]);

  if (!tab) return null;

  const { title, icon: Icon, badgeBg, badgeText } = META[tab];

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = draftTitle.trim() || "Untitled note";
    const cleanBody = draftBody.trim();
    if (!cleanBody && !draftTitle.trim()) return;
    const next: QuickNote[] = [
      {
        id: `${Date.now()}`,
        title: cleanTitle,
        body: cleanBody,
        updatedAt: new Date().toLocaleString([], {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        }),
      },
      ...notes,
    ];
    setNotes(next);
    saveNotes(next);
    setDraftTitle("");
    setDraftBody("");
  };

  const handleDeleteNote = (id: string) => {
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    saveNotes(next);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[85dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
      >
        <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-[#E5E7EB] px-5">
          <div className="flex items-center gap-2.5">
            <span className={`flex h-8 w-8 items-center justify-center rounded-[8px] ${badgeBg} ${badgeText}`}>
              <Icon className="h-4 w-4" />
            </span>
            <h2 className="text-[16px] font-semibold text-[#131619]">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6E7680] transition-colors hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {tab === "recordings" && (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FEF2F2] text-[#E02828]">
                <Disc3 className="h-7 w-7" />
              </span>
              <p className="mt-3 text-[15px] font-semibold text-[#131619]">
                No recordings yet
              </p>
              <p className="mt-1.5 max-w-[340px] text-[13px] text-[#6E7680]">
                Cloud recording is not configured in this guest-only workspace. It requires LiveKit Egress and external object storage.
              </p>
            </div>
          )}

          {tab === "summaries" && (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EEF2FF] text-[#4F46E5]">
                <FileText className="h-7 w-7" />
              </span>
              <p className="mt-3 text-[15px] font-semibold text-[#131619]">
                No meeting summaries yet
              </p>
              <p className="mt-1.5 max-w-[340px] text-[13px] text-[#6E7680]">
                Automated AI summaries are not configured in this workspace. They require live speech-to-text transcription and an LLM integration.
              </p>
            </div>
          )}

          {tab === "chat" && (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EBF3FE] text-[#0B5CFF]">
                <MessageSquare className="h-7 w-7" />
              </span>
              <p className="mt-3 text-[15px] font-semibold text-[#131619]">
                Meeting chat lives inside each room
              </p>
              <p className="mt-1.5 max-w-[340px] text-[13px] text-[#6E7680]">
                Start or join a meeting to send public group messages and private direct messages in real time.
              </p>
            </div>
          )}

          {tab === "contacts" && (
            <div className="flex flex-col items-center py-8 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ECFDF5] text-[#16A34A]">
                <Users className="h-7 w-7" />
              </span>
              <p className="mt-3 text-[15px] font-semibold text-[#131619]">
                Guest-only workspace
              </p>
              <p className="mt-1.5 max-w-[340px] text-[13px] text-[#6E7680]">
                There are no user accounts or contact directories. Share a meeting ID or invitation link to invite anyone directly.
              </p>
            </div>
          )}

          {tab === "notes" && (
            <div className="space-y-4">
              <form onSubmit={handleAddNote} className="space-y-2.5 rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-3.5">
                <Input
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="Note title"
                  maxLength={80}
                />
                <textarea
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  placeholder="Write your meeting notes..."
                  rows={3}
                  className="w-full rounded-[8px] border border-[#CDD2D9] bg-white px-3 py-2 text-[13px] text-[#131619] placeholder:text-[#6E7680] focus:border-[#0B5CFF] focus:outline-none"
                />
                <div className="flex justify-end">
                  <Button type="submit" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    Save note
                  </Button>
                </div>
              </form>

              {notes.length === 0 ? (
                <p className="py-6 text-center text-[13px] text-[#6E7680]">
                  No notes saved yet. Notes stay privately in this browser.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {notes.map((note) => (
                    <div
                      key={note.id}
                      className="rounded-[10px] border border-[#E5E7EB] bg-white p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[13.5px] font-semibold text-[#131619]">
                          {note.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => handleDeleteNote(note.id)}
                          aria-label={`Delete ${note.title}`}
                          className="rounded-[6px] p-1 text-[#6E7680] hover:bg-[#FEF2F2] hover:text-[#E02828] cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {note.body && (
                        <p className="mt-1 whitespace-pre-wrap text-[12.5px] text-[#4B5563]">
                          {note.body}
                        </p>
                      )}
                      <p className="mt-2 text-[11px] text-[#9CA3AF]">{note.updatedAt}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
