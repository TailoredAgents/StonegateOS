"use client";

import React from "react";
import { Button, cn } from "@myst-os/ui";
import { formatServiceLabel } from "@/lib/service-labels";
import { agentActionTemporaryBlocker } from "../lib/agent-action-availability";
import {
  type AgentActionApprovalProof,
  type AgentActionType,
  isExactAgentRecordVersion,
  parseAgentActionApprovalProof,
  parseAgentActionMutationSuccess,
} from "../lib/agent-action-mutation";
import {
  readTeamMutationError,
  readTeamMutationException,
} from "../lib/mutation-feedback";
import { TEAM_TIME_ZONE } from "../lib/timezone";

type BookingSuggestion = {
  startAt: string;
  endAt: string;
  reason: string;
  services?: string[];
};
type BookingOption = BookingSuggestion & {
  services?: string[];
  selectedService?: string;
};

type ActionSuggestion = {
  id: string;
  type: AgentActionType;
  summary: string;
  payload: Record<string, unknown>;
  context?: {
    appointmentStartAt?: string | null;
    propertyLabel?: string;
  };
  note?: string | null;
};

type ActionStatus =
  | { state: "idle" }
  | { state: "running" }
  | { state: "success"; message?: string }
  | { state: "error"; message?: string };

type Message = {
  id: string;
  sender: "bot" | "user";
  text: string;
  booking?: {
    contactId: string;
    propertyId: string;
    suggestions: BookingOption[];
    propertyLabel?: string;
  };
  actions?: ActionSuggestion[];
};

type ContactOption = {
  id: string;
  name: string;
  properties: Array<{
    id: string;
    label: string;
    addressLine1: string;
    city: string;
    state: string;
    postalCode: string;
  }>;
};

type ContactCandidate = {
  id: string;
  name?: string | null;
  phone?: string | null;
  phoneE164?: string | null;
  email?: string | null;
  lastActivityAt?: string | null;
  addressLine1?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
};

type AppointmentCandidate = {
  id: string;
  status: string | null;
  startAt: string | null;
  updatedAt: string;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};

const ACTION_REVIEW_DETAILS: Record<
  ActionSuggestion["type"],
  { permission: string; effect: string }
> = {
  create_contact: {
    permission: "Contacts, properties, and pipeline write access",
    effect: "Creates internal CRM records; no customer message is sent",
  },
  create_quote: {
    permission: "Quote write plus contact/property read access",
    effect: "Creates an internal quote draft; it is not sent automatically",
  },
  create_task: {
    permission: "Appointment update access",
    effect: "Adds an internal appointment task",
  },
  book_appointment: {
    permission: "Booking management access",
    effect: "Creates an appointment and may queue configured calendar updates",
  },
  cancel_appointment: {
    permission: "Appointment update and external-send access",
    effect:
      "Cancels the selected appointment and may queue a customer cancellation notice",
  },
  reschedule_appointment: {
    permission: "Appointment update access",
    effect: "Changes the selected appointment time",
  },
  send_text: {
    permission: "Message write and external-send access",
    effect: "Queues the displayed SMS for the selected customer",
  },
  create_reminder: {
    permission: "Contact write access",
    effect: "Creates an internal follow-up reminder",
  },
  add_contact_note: {
    permission: "Contact write access",
    effect: "Adds an internal CRM note",
  },
  google_ads_recommendations_bulk_update: {
    permission: "Marketing write access",
    effect: "Changes internal recommendation review state only",
  },
  google_ads_recommendations_bulk_apply: {
    permission: "Marketing apply access",
    effect: "Requests the displayed changes from Google Ads",
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0,
      )
    : [];
}

function readContactCandidates(value: unknown): ContactCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (!isRecord(candidate) || typeof candidate["id"] !== "string") {
      return [];
    }
    const readOptionalString = (key: string): string | null | undefined => {
      const field = candidate[key];
      return typeof field === "string" || field === null ? field : undefined;
    };
    return [
      {
        id: candidate["id"],
        name: readOptionalString("name"),
        phone: readOptionalString("phone"),
        phoneE164: readOptionalString("phoneE164"),
        email: readOptionalString("email"),
        lastActivityAt: readOptionalString("lastActivityAt"),
        addressLine1: readOptionalString("addressLine1"),
        city: readOptionalString("city"),
        state: readOptionalString("state"),
        postalCode: readOptionalString("postalCode"),
      },
    ];
  });
}

function readAppointmentCandidates(value: unknown): AppointmentCandidate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate) => {
    if (
      !isRecord(candidate) ||
      typeof candidate["id"] !== "string" ||
      !isExactAgentRecordVersion(candidate["updatedAt"])
    ) {
      return [];
    }
    const optionalString = (key: string): string | null => {
      const field = candidate[key];
      return typeof field === "string" ? field : null;
    };
    return [
      {
        id: candidate["id"],
        status: optionalString("status"),
        startAt: optionalString("startAt"),
        updatedAt: candidate["updatedAt"],
        addressLine1: optionalString("addressLine1"),
        city: optionalString("city"),
        state: optionalString("state"),
        postalCode: optionalString("postalCode"),
      },
    ];
  });
}

function readActionResult(value: unknown): {
  summary: string;
  appointmentId: string | null;
} {
  if (!isRecord(value)) {
    return { summary: "Action completed", appointmentId: null };
  }
  return {
    summary:
      typeof value["summary"] === "string" && value["summary"].trim()
        ? value["summary"].trim()
        : "Action completed",
    appointmentId:
      typeof value["appointmentId"] === "string" &&
      value["appointmentId"].trim()
        ? value["appointmentId"].trim()
        : null,
  };
}

function readApprovalProof(
  value: unknown,
  actorId: string,
): AgentActionApprovalProof | null {
  if (!isRecord(value) || value["ok"] !== true) return null;
  const data = isRecord(value["data"]) ? value["data"] : null;
  const receipt = isRecord(value["receipt"]) ? value["receipt"] : null;
  if (!data || receipt?.["actorId"] !== actorId) return null;
  return parseAgentActionApprovalProof(data["proof"]);
}

function actionTargetEntityId(
  actionType: AgentActionType,
  payload: Record<string, unknown>,
): string | null {
  if (
    actionType === "cancel_appointment" ||
    actionType === "reschedule_appointment"
  ) {
    return typeof payload["appointmentId"] === "string"
      ? payload["appointmentId"].trim() || null
      : null;
  }
  return null;
}

function actionExpectedVersion(
  actionType: AgentActionType,
  payload: Record<string, unknown>,
): string | null {
  if (
    actionType !== "cancel_appointment" &&
    actionType !== "reschedule_appointment"
  ) {
    return null;
  }
  const version = payload["expectedVersion"];
  return isExactAgentRecordVersion(version) ? version : null;
}

class AgentActionRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentActionRequestError";
  }
}

function pickBestAudioMimeType(): string | undefined {
  if (typeof window === "undefined") return undefined;
  if (typeof MediaRecorder === "undefined") return undefined;
  const isTypeSupported =
    typeof MediaRecorder.isTypeSupported === "function"
      ? MediaRecorder.isTypeSupported.bind(MediaRecorder)
      : null;
  if (!isTypeSupported) return undefined;

  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
    "audio/mpeg",
  ];

  for (const mime of candidates) {
    if (isTypeSupported(mime)) return mime;
  }
  return undefined;
}

function filenameForMimeType(mimeType?: string | null): string {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.includes("mp4")) return "audio.mp4";
  if (mime.includes("mpeg")) return "audio.mp3";
  if (mime.includes("ogg")) return "audio.ogg";
  return "audio.webm";
}

const TEAM_SUGGESTIONS: string[] = [
  "Summarize today's schedule for the crew.",
  "Draft a follow-up text after a quote visit.",
  "Send a good reply text to this contact.",
  "Send a text that says “On my way — see you soon.”",
  "Summarize recent notes for a lead.",
  "Help me prepare for a junk removal estimate.",
];

function fallbackResponse(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("schedule"))
    return "Today's run: morning appliance pickup, mid-day garage cleanout, late afternoon curbside furniture haul. Keep tie-downs and dollies ready.";
  if (m.includes("follow-up") || m.includes("text"))
    return "Example follow-up: Thanks for having us out today! Let me know if you have questions about the quote.";
  if (m.includes("note") || m.includes("pipeline"))
    return "Review pipeline cards for New and Booked, add a quick note after each call, and mark leads contacted so the team stays in sync.";
  if (m.includes("stain") || m.includes("rust"))
    return "For heavy items: team lift with straps/dollies, protect floors, and clear pathways. Separate recyclables when possible.";
  return "Got it! Emphasize safety, document before/after photos, and keep the customer looped in.";
}

type AssistantPayload = {
  reply?: string;
  actionNote?: string;
  booking?: {
    contactId: string;
    propertyId: string;
    suggestions: BookingOption[];
    propertyLabel?: string;
  };
  actions?: ActionSuggestion[];
};

async function callAssistant(
  message: string,
  contactId?: string,
  propertyId?: string,
  propertyMeta?: {
    addressLine1?: string;
    city?: string;
    state?: string;
    postalCode?: string;
  },
): Promise<AssistantPayload | null> {
  try {
    const response = await fetch("/api/team/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        contactId,
        propertyId,
        property: propertyMeta,
        mode: "team",
      }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as AssistantPayload;
    return data ?? null;
  } catch {
    return null;
  }
}

export function TeamChatClient({
  contacts,
  actorId,
}: {
  contacts: ContactOption[];
  actorId: string;
}) {
  const [messages, setMessages] = React.useState<Message[]>([
    {
      id: "intro",
      sender: "bot",
      text: "Hi! I'm Stonegate Assist. I can draft replies and suggest actions (send a text, book/reschedule, add notes, create contacts). Nothing happens until you confirm.",
    },
  ]);
  const [input, setInput] = React.useState("");
  const [isSending, setIsSending] = React.useState(false);
  const [isRecording, setIsRecording] = React.useState(false);
  const [isTranscribing, setIsTranscribing] = React.useState(false);
  const [talkError, setTalkError] = React.useState<string | null>(null);
  const [supportsRecording, setSupportsRecording] = React.useState(false);
  const defaultContextContact = contacts.length === 1 ? contacts[0] : null;
  const defaultContextProperty =
    defaultContextContact?.properties?.length === 1
      ? defaultContextContact.properties[0]
      : null;
  const [bookingInFlight, setBookingInFlight] = React.useState(false);
  const [bookingStatus, setBookingStatus] = React.useState<
    | { state: "idle" }
    | { state: "confirming"; label: string }
    | { state: "success"; message: string }
    | { state: "error"; message: string }
  >({ state: "idle" });
  const [actionStatuses, setActionStatuses] = React.useState<
    Record<string, ActionStatus>
  >({});
  const [actionServices, setActionServices] = React.useState<
    Record<string, string>
  >({});
  const [actionNotes, setActionNotes] = React.useState<Record<string, string>>(
    {},
  );
  const [actionDurations, setActionDurations] = React.useState<
    Record<string, number>
  >({});
  const [actionTravel, setActionTravel] = React.useState<
    Record<string, number>
  >({});
  const [actionStartDate, setActionStartDate] = React.useState<
    Record<string, string>
  >({});
  const [actionStartTime, setActionStartTime] = React.useState<
    Record<string, string>
  >({});
  const [actionReminderDate, setActionReminderDate] = React.useState<
    Record<string, string>
  >({});
  const [actionReminderTime, setActionReminderTime] = React.useState<
    Record<string, string>
  >({});
  const [actionReminderTitle, setActionReminderTitle] = React.useState<
    Record<string, string>
  >({});
  const [actionHistory, setActionHistory] = React.useState<
    Array<{
      id: string;
      summary: string;
      status: ActionStatus["state"];
      message?: string;
    }>
  >([]);
  const [lastBooked, setLastBooked] = React.useState<{
    appointmentId: string;
    message: string;
    version: string;
  } | null>(null);
  const [undoStatus, setUndoStatus] = React.useState<ActionStatus>({
    state: "idle",
  });
  const [actionPickedContacts, setActionPickedContacts] = React.useState<
    Record<string, ContactCandidate | null>
  >({});
  const [actionPickedAppointments, setActionPickedAppointments] =
    React.useState<Record<string, AppointmentCandidate | null>>({});
  const endRef = React.useRef<HTMLDivElement>(null);
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const lastBotMessageRef = React.useRef<string>("");
  const activeActionExecutionsRef = React.useRef<Set<string>>(new Set());
  const completedActionExecutionsRef = React.useRef<Set<string>>(new Set());
  const actionMutationKeysRef = React.useRef<
    Map<string, { fingerprint: string; key: string }>
  >(new Map());
  const actionApprovalProofsRef = React.useRef<
    Map<
      string,
      {
        fingerprint: string;
        key: string;
        proof: AgentActionApprovalProof;
      }
    >
  >(new Map());
  const bookingApprovalIdsRef = React.useRef<Map<string, string>>(new Map());

  React.useEffect(() => {
    const t = setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 120);
    return () => clearTimeout(t);
  }, [messages]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const hasGetUserMedia =
      "mediaDevices" in navigator &&
      typeof navigator.mediaDevices.getUserMedia === "function";
    const hasMediaRecorder = typeof MediaRecorder === "function";
    setSupportsRecording(hasGetUserMedia && hasMediaRecorder);
  }, []);

  const lastBotMessageId = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.sender === "bot") return messages[i]!.id;
    }
    return null;
  }, [messages]);

  const pickBestCandidate = React.useCallback(
    (candidates: ContactCandidate[]): ContactCandidate | null => {
      if (!Array.isArray(candidates) || candidates.length === 0) return null;
      const sorted = [...candidates].sort((a, b) => {
        const at =
          typeof a?.lastActivityAt === "string"
            ? Date.parse(a.lastActivityAt)
            : NaN;
        const bt =
          typeof b?.lastActivityAt === "string"
            ? Date.parse(b.lastActivityAt)
            : NaN;
        const aTime = Number.isFinite(at) ? at : 0;
        const bTime = Number.isFinite(bt) ? bt : 0;
        return bTime - aTime;
      });
      return sorted[0] ?? null;
    },
    [],
  );

  const formatCandidateLabel = React.useCallback(
    (candidate: ContactCandidate | null | undefined): string => {
      if (!candidate) return "";
      const name = (candidate.name ?? "").toString().trim();
      const phone = (candidate.phoneE164 ?? candidate.phone ?? "")
        .toString()
        .trim();
      const zip = (candidate.postalCode ?? "").toString().trim();
      return [name || null, phone || null, zip ? `(${zip})` : null]
        .filter(Boolean)
        .join(" ");
    },
    [],
  );

  const formatAppointmentCandidate = React.useCallback(
    (candidate: AppointmentCandidate): string => {
      const when = candidate.startAt
        ? new Date(candidate.startAt).toLocaleString(undefined, {
            timeZone: TEAM_TIME_ZONE,
          })
        : "Time not set";
      const address = [candidate.addressLine1, candidate.city, candidate.state]
        .filter(Boolean)
        .join(", ");
      return address ? `${when} — ${address}` : when;
    },
    [],
  );

  const handleSend = React.useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || isSending) return;
      setIsSending(true);
      setMessages((prev) => [
        ...prev,
        { id: crypto.randomUUID(), sender: "user", text },
      ]);
      setInput("");

      const payload = await callAssistant(
        text,
        defaultContextContact?.id ?? undefined,
        defaultContextProperty?.id ?? undefined,
        defaultContextProperty
          ? {
              addressLine1: defaultContextProperty.addressLine1,
              city: defaultContextProperty.city,
              state: defaultContextProperty.state,
              postalCode: defaultContextProperty.postalCode,
            }
          : undefined,
      );
      const reply = payload?.reply?.trim() || fallbackResponse(text);
      const actionNote = payload?.actionNote?.trim();
      const combinedReply = actionNote ? `${reply}\n\n${actionNote}` : reply;
      const booking =
        payload?.booking && payload.booking.suggestions.length
          ? {
              contactId: payload.booking.contactId,
              propertyId: payload.booking.propertyId,
              suggestions: payload.booking.suggestions,
              propertyLabel: payload.booking.propertyLabel,
            }
          : undefined;
      const actions =
        payload?.actions && payload.actions.length
          ? payload.actions
          : undefined;

      if (actions && actions.length) {
        setActionStatuses((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (!next[action.id]) {
              next[action.id] = { state: "idle" };
            }
          }
          return next;
        });
        setActionServices((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (!next[action.id]) {
              const svc =
                readStringList(action.payload["services"])[0] ??
                "junk_removal_primary";
              next[action.id] = svc;
            }
          }
          return next;
        });
        setActionNotes((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (!next[action.id]) {
              const prefill =
                typeof action.note === "string"
                  ? action.note
                  : typeof action.payload?.["notes"] === "string"
                    ? action.payload["notes"]
                    : typeof action.payload?.["note"] === "string"
                      ? action.payload["note"]
                      : typeof action.payload?.["body"] === "string"
                        ? action.payload["body"]
                        : "";
              next[action.id] = prefill ?? "";
            }
          }
          return next;
        });
        setActionReminderTitle((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (action.type !== "create_reminder" || next[action.id]) continue;
            const title =
              typeof action.payload?.["title"] === "string" &&
              action.payload["title"].trim().length
                ? action.payload["title"].trim()
                : "Call back";
            next[action.id] = title;
          }
          return next;
        });
        setActionReminderDate((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (action.type !== "create_reminder" || next[action.id]) continue;
            const dueAt =
              typeof action.payload?.["dueAt"] === "string"
                ? action.payload["dueAt"]
                : "";
            const date = dueAt ? new Date(dueAt) : null;
            next[action.id] =
              date && !Number.isNaN(date.getTime())
                ? date.toLocaleDateString("en-CA", { timeZone: TEAM_TIME_ZONE })
                : "";
          }
          return next;
        });
        setActionReminderTime((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (action.type !== "create_reminder" || next[action.id]) continue;
            const dueAt =
              typeof action.payload?.["dueAt"] === "string"
                ? action.payload["dueAt"]
                : "";
            const date = dueAt ? new Date(dueAt) : null;
            next[action.id] =
              date && !Number.isNaN(date.getTime())
                ? date.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: TEAM_TIME_ZONE,
                  })
                : "";
          }
          return next;
        });
        setActionDurations((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (
              (action.type === "book_appointment" ||
                action.type === "reschedule_appointment") &&
              !next[action.id]
            ) {
              next[action.id] =
                typeof action.payload?.["durationMinutes"] === "number" &&
                action.payload["durationMinutes"] > 0
                  ? action.payload["durationMinutes"]
                  : 60;
            }
          }
          return next;
        });
        setActionTravel((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (
              (action.type === "book_appointment" ||
                action.type === "reschedule_appointment") &&
              !next[action.id]
            ) {
              next[action.id] =
                typeof action.payload?.["travelBufferMinutes"] === "number" &&
                action.payload["travelBufferMinutes"] >= 0
                  ? action.payload["travelBufferMinutes"]
                  : 30;
            }
          }
          return next;
        });
        setActionStartDate((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (
              (action.type === "book_appointment" ||
                action.type === "reschedule_appointment") &&
              !next[action.id]
            ) {
              const startAt = action.payload["startAt"];
              const start =
                typeof startAt === "string" && startAt
                  ? new Date(startAt)
                  : null;
              next[action.id] = start ? start.toISOString().slice(0, 10) : "";
            }
          }
          return next;
        });
        setActionStartTime((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (
              (action.type === "book_appointment" ||
                action.type === "reschedule_appointment") &&
              !next[action.id]
            ) {
              const startAt = action.payload["startAt"];
              const start =
                typeof startAt === "string" && startAt
                  ? new Date(startAt)
                  : null;
              next[action.id] = start
                ? start.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: false,
                    timeZone: TEAM_TIME_ZONE,
                  })
                : "";
            }
          }
          return next;
        });

        setActionPickedContacts((prev) => {
          const next = { ...prev };
          for (const action of actions) {
            if (next[action.id]) continue;
            const requiresContact =
              action.type === "send_text" || action.type === "book_appointment";
            const hasContactId =
              typeof action.payload?.["contactId"] === "string" &&
              action.payload["contactId"].trim().length > 0;
            if (!requiresContact || hasContactId) continue;
            const candidates = readContactCandidates(
              action.payload["contactCandidates"],
            );
            const best = pickBestCandidate(candidates);
            if (best) next[action.id] = best;
          }
          return next;
        });
      }
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sender: "bot",
          text: combinedReply,
          ...(booking ? { booking } : {}),
          ...(actions ? { actions } : {}),
        },
      ]);
      lastBotMessageRef.current = combinedReply;
      setIsSending(false);
    },
    [
      defaultContextContact,
      defaultContextProperty,
      isSending,
      pickBestCandidate,
    ],
  );

  const handleSubmit = React.useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      void handleSend(input);
    },
    [handleSend, input],
  );

  const uploadAudio = React.useCallback(
    async (blob: Blob, filename: string) => {
      const form = new FormData();
      form.append("audio", blob, filename);
      const res = await fetch("/api/chat/stt", { method: "POST", body: form });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        throw new Error(
          `stt_failed_http_${res.status}:${bodyText.slice(0, 140)}`,
        );
      }
      const data = (await res.json().catch(() => null)) as {
        transcript?: string;
      } | null;
      const transcript = data?.transcript?.trim() ?? "";
      if (!transcript.length) throw new Error("empty_transcript");
      setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    },
    [],
  );

  const handleMicToggle = React.useCallback(async () => {
    if (!supportsRecording) return;
    if (isTranscribing) return;
    if (isRecording) {
      const mr = mediaRecorderRef.current;
      setIsRecording(false);
      setIsTranscribing(true);
      if (!mr) {
        setTalkError("Recording session not found. Try again.");
        setIsTranscribing(false);
        return;
      }
      try {
        if (typeof mr.requestData === "function") {
          mr.requestData();
        }
        if (mr.state !== "inactive") {
          mr.stop();
        } else {
          setTalkError("Recording already stopped. Try again.");
          setIsTranscribing(false);
        }
      } catch (error) {
        setTalkError(
          (error as Error).message || "Failed to stop recording. Try again.",
        );
        setIsTranscribing(false);
      }
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      setTalkError(null);
      const preferredMimeType = pickBestAudioMimeType();
      const mr = preferredMimeType
        ? new MediaRecorder(stream, { mimeType: preferredMimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      mr.ondataavailable = (e: BlobEvent) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };
      mr.onstop = async () => {
        try {
          const firstChunk = chunksRef.current[0];
          const mimeType = firstChunk?.type || mr.mimeType || "audio/webm";
          const blob = new Blob(chunksRef.current, { type: mimeType });
          if (!blob.size) {
            setTalkError(
              "No audio captured. Check mic permissions and try again.",
            );
            return;
          }
          const filename = filenameForMimeType(mimeType);
          await uploadAudio(blob, filename);
        } catch (error) {
          setTalkError(
            (error as Error).message || "Transcription failed. Try again.",
          );
        } finally {
          mediaRecorderRef.current = null;
          stream.getTracks().forEach((t) => t.stop());
          setIsTranscribing(false);
        }
      };
      mr.onerror = () => {
        setTalkError("Recording failed. Try again.");
        setIsTranscribing(false);
        mediaRecorderRef.current = null;
        stream.getTracks().forEach((t) => t.stop());
      };
      mediaRecorderRef.current = mr;
      setIsRecording(true);
      setIsTranscribing(false);
      mr.start(250);
    } catch {
      setTalkError(
        "Mic permission blocked or unavailable on this device/browser.",
      );
      setIsRecording(false);
      setIsTranscribing(false);
    }
  }, [supportsRecording, isTranscribing, isRecording, uploadAudio]);

  const handleSpeak = React.useCallback(async (override?: string) => {
    const text = (override ?? lastBotMessageRef.current).trim();
    if (!text) return;
    try {
      const res = await fetch("/api/chat/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) return;
      const arrayBuffer = await res.arrayBuffer();
      const blob = new Blob([arrayBuffer], { type: "audio/mpeg" });
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.play().catch(() => undefined);
    } catch {
      // ignore
    }
  }, []);

  const formatSlot = React.useCallback(
    (suggestion: BookingSuggestion): string => {
      const start = new Date(suggestion.startAt);
      const end = new Date(suggestion.endAt);
      return `${start.toLocaleString(undefined, {
        weekday: "short",
        hour: "numeric",
        minute: "2-digit",
        timeZone: TEAM_TIME_ZONE,
      })} - ${end.toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
        timeZone: TEAM_TIME_ZONE,
      })}`;
    },
    [],
  );

  const executeApprovedAction = React.useCallback(
    async (
      action: Pick<ActionSuggestion, "id" | "type">,
      payload: Record<string, unknown>,
    ) => {
      const temporaryBlocker = agentActionTemporaryBlocker(action.type);
      if (temporaryBlocker) {
        throw new AgentActionRequestError(temporaryBlocker);
      }
      if (
        activeActionExecutionsRef.current.has(action.id) ||
        completedActionExecutionsRef.current.has(action.id)
      ) {
        throw new AgentActionRequestError(
          "This approved action is already running or completed.",
        );
      }

      const expectedVersion = actionExpectedVersion(action.type, payload);
      if (
        (action.type === "cancel_appointment" ||
          action.type === "reschedule_appointment") &&
        !expectedVersion
      ) {
        throw new AgentActionRequestError(
          "The appointment version is missing. Ask the Agent to refresh the appointment before approving this change.",
        );
      }

      const fingerprint = JSON.stringify({ type: action.type, payload });
      const previousKey = actionMutationKeysRef.current.get(action.id);
      const idempotencyKey =
        previousKey?.fingerprint === fingerprint
          ? previousKey.key
          : `agent:${action.id}:${crypto.randomUUID()}`;
      actionMutationKeysRef.current.set(action.id, {
        fingerprint,
        key: idempotencyKey,
      });
      activeActionExecutionsRef.current.add(action.id);

      try {
        const previousApproval = actionApprovalProofsRef.current.get(action.id);
        let approvalProof =
          previousApproval?.fingerprint === fingerprint
            ? previousApproval.proof
            : null;
        if (!approvalProof) {
          const approvalKey = `agent-approval:${action.id}:${crypto.randomUUID()}`;
          const approvalResponse = await fetch("/api/chat/action-approvals", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": approvalKey,
              ...(expectedVersion
                ? { "If-Match": `"${expectedVersion}"` }
                : {}),
            },
            body: JSON.stringify({
              actionType: action.type,
              actionId: action.id,
              payload,
            }),
          });
          if (!approvalResponse.ok) {
            throw new AgentActionRequestError(
              await readTeamMutationError(
                approvalResponse,
                "The Agent approval could not be issued",
              ),
            );
          }
          const approvalCandidate: unknown = await approvalResponse
            .json()
            .catch(() => null);
          approvalProof = readApprovalProof(approvalCandidate, actorId);
          if (!approvalProof) {
            throw new AgentActionRequestError(
              "The approval service returned an unreadable proof, so no action was executed.",
            );
          }
          actionApprovalProofsRef.current.set(action.id, {
            fingerprint,
            key: approvalKey,
            proof: approvalProof,
          });
        }
        const response = await fetch("/api/chat/actions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": idempotencyKey,
            "X-Agent-Approval-Id": approvalProof.approvalId,
            ...(expectedVersion ? { "If-Match": `"${expectedVersion}"` } : {}),
          },
          body: JSON.stringify({
            type: action.type,
            actionId: action.id,
            payload,
            approval: approvalProof,
          }),
        });
        if (!response.ok) {
          const errorPayload: unknown = await response
            .clone()
            .json()
            .catch(() => null);
          if (
            response.status === 409 &&
            isRecord(errorPayload) &&
            typeof errorPayload["message"] === "string" &&
            errorPayload["message"].toLowerCase().includes("approval expired")
          ) {
            actionApprovalProofsRef.current.delete(action.id);
            actionMutationKeysRef.current.delete(action.id);
          }
          throw new AgentActionRequestError(
            await readTeamMutationError(
              response,
              "The Agent action could not be completed",
            ),
          );
        }

        const candidate: unknown = await response.json().catch(() => null);
        const success = parseAgentActionMutationSuccess(candidate, {
          actionType: action.type,
          actorId,
          targetEntityId: actionTargetEntityId(action.type, payload),
          expectedVersion,
        });
        if (!success) {
          throw new AgentActionRequestError(
            "The service returned an unreadable success receipt, so no success is being claimed. Keep these inputs and refresh before retrying to avoid a duplicate.",
          );
        }
        completedActionExecutionsRef.current.add(action.id);
        return success;
      } catch (error) {
        if (error instanceof AgentActionRequestError) throw error;
        throw new AgentActionRequestError(
          readTeamMutationException(
            error,
            "The Agent action could not be completed",
          ),
        );
      } finally {
        activeActionExecutionsRef.current.delete(action.id);
      }
    },
    [actorId],
  );

  const handleBook = React.useCallback(
    async (
      booking: NonNullable<Message["booking"]>,
      suggestion: BookingOption,
    ) => {
      if (bookingInFlight) return;
      const contact = contacts.find((c) => c.id === booking.contactId);
      const property = contact?.properties.find(
        (p) => p.id === booking.propertyId,
      );
      const confirmLabel = `${formatSlot(suggestion)}${property ? ` at ${property.label}` : ""}`;
      const approvalFingerprint = `${booking.contactId}:${booking.propertyId}:${suggestion.startAt}`;
      let approvalId = bookingApprovalIdsRef.current.get(approvalFingerprint);
      if (!approvalId) {
        approvalId = crypto.randomUUID();
        bookingApprovalIdsRef.current.set(approvalFingerprint, approvalId);
      }
      setBookingStatus({ state: "confirming", label: confirmLabel });
      setBookingInFlight(true);
      try {
        const success = await executeApprovedAction(
          { id: approvalId, type: "book_appointment" },
          {
            contactId: booking.contactId,
            propertyId: booking.propertyId,
            startAt: suggestion.startAt,
            durationMinutes: 60,
            travelBufferMinutes: 30,
            services:
              suggestion.selectedService && suggestion.selectedService.length
                ? [suggestion.selectedService]
                : suggestion.services && suggestion.services.length
                  ? suggestion.services
                  : ["junk_removal_primary"],
          },
        );
        const data = success.data.result;
        const when =
          typeof data["startAt"] === "string"
            ? new Date(data["startAt"]).toLocaleString(undefined, {
                timeZone: TEAM_TIME_ZONE,
              })
            : formatSlot(suggestion);
        setBookingStatus({
          state: "success",
          message: `Booked ${when}${contact ? ` for ${contact.name}` : ""}${property ? ` at ${property.label}` : ""}.`,
        });
        if (
          typeof data["appointmentId"] === "string" &&
          isExactAgentRecordVersion(success.receipt.version)
        ) {
          setLastBooked({
            appointmentId: data["appointmentId"],
            message: `Booked ${when}`,
            version: success.receipt.version,
          });
        }
      } catch (error) {
        setBookingStatus({
          state: "error",
          message:
            error instanceof Error
              ? error.message
              : "The booking result could not be confirmed.",
        });
      } finally {
        setBookingInFlight(false);
      }
    },
    [bookingInFlight, contacts, executeApprovedAction, formatSlot],
  );

  const handleActionDismiss = React.useCallback(
    (messageId: string, actionId: string) => {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === messageId
            ? {
                ...msg,
                actions:
                  msg.actions?.filter((action) => action.id !== actionId) ?? [],
              }
            : msg,
        ),
      );
      setActionStatuses((prev) => {
        const next = { ...prev };
        delete next[actionId];
        return next;
      });
    },
    [],
  );

  const handleActionConfirm = React.useCallback(
    async (action: ActionSuggestion) => {
      if (
        activeActionExecutionsRef.current.has(action.id) ||
        completedActionExecutionsRef.current.has(action.id)
      ) {
        return;
      }
      setActionStatuses((prev) => ({
        ...prev,
        [action.id]: { state: "running" },
      }));
      try {
        const payload = { ...action.payload };
        const picked = actionPickedContacts[action.id];
        if (
          picked &&
          typeof picked.id === "string" &&
          picked.id.trim().length > 0
        ) {
          payload["contactId"] = picked.id.trim();
        }
        const pickedAppointment = actionPickedAppointments[action.id];
        if (pickedAppointment) {
          payload["appointmentId"] = pickedAppointment.id;
          payload["expectedVersion"] = pickedAppointment.updatedAt;
        }
        delete payload["contactLabel"];
        delete payload["contactCandidates"];
        delete payload["appointmentCandidates"];
        if (action.type === "send_text" || action.type === "book_appointment") {
          if (
            typeof payload["contactId"] !== "string" ||
            !payload["contactId"].trim().length
          ) {
            setActionStatuses((prev) => ({
              ...prev,
              [action.id]: {
                state: "error",
                message: "Pick the correct contact first.",
              },
            }));
            return;
          }
        }
        const note = actionNotes[action.id]?.trim();
        if (note && note.length > 0) {
          if (action.type === "send_text") {
            payload["body"] = note;
          } else if (action.type === "add_contact_note") {
            payload["body"] = note;
          } else if (action.type === "create_reminder") {
            payload["notes"] = note;
          } else if (
            action.type === "create_task" ||
            action.type === "book_appointment"
          ) {
            payload["note"] = note;
          } else if (action.type === "create_quote") {
            payload["notes"] = note;
          } else if (action.type === "google_ads_recommendations_bulk_update") {
            payload["note"] = note;
          }
        }
        if (action.type === "create_reminder") {
          const title = actionReminderTitle[action.id]?.trim();
          if (title && title.length) {
            payload["title"] = title;
          }
          const datePart = actionReminderDate[action.id];
          const timePart = actionReminderTime[action.id];
          if (datePart) {
            const iso = timePart
              ? `${datePart}T${timePart}:00`
              : `${datePart}T09:00:00`;
            payload["dueAt"] = new Date(iso).toISOString();
          }
        }
        if (action.type === "book_appointment") {
          const selected = actionServices[action.id];
          const proposedServices = readStringList(action.payload["services"]);
          payload["services"] = selected?.length
            ? [selected]
            : proposedServices.length
              ? proposedServices
              : ["junk_removal_primary"];
          const chosenDuration = actionDurations[action.id];
          const proposedDuration = action.payload["durationMinutes"];
          payload["durationMinutes"] =
            typeof chosenDuration === "number" && chosenDuration > 0
              ? chosenDuration
              : typeof proposedDuration === "number" && proposedDuration > 0
                ? proposedDuration
                : 60;
          const chosenTravel = actionTravel[action.id];
          const proposedTravel = action.payload["travelBufferMinutes"];
          payload["travelBufferMinutes"] =
            typeof chosenTravel === "number" && chosenTravel >= 0
              ? chosenTravel
              : typeof proposedTravel === "number" && proposedTravel >= 0
                ? proposedTravel
                : 30;
          const datePart = actionStartDate[action.id];
          const timePart = actionStartTime[action.id];
          if (datePart) {
            const iso = timePart
              ? `${datePart}T${timePart}:00`
              : `${datePart}T09:00:00`;
            payload["startAt"] = new Date(iso).toISOString();
          }
        }
        if (action.type === "reschedule_appointment") {
          const chosenDuration = actionDurations[action.id];
          const proposedDuration = action.payload["durationMinutes"];
          payload["durationMinutes"] =
            typeof chosenDuration === "number" && chosenDuration > 0
              ? chosenDuration
              : typeof proposedDuration === "number" && proposedDuration > 0
                ? proposedDuration
                : 60;
          const chosenTravel = actionTravel[action.id];
          const proposedTravel = action.payload["travelBufferMinutes"];
          payload["travelBufferMinutes"] =
            typeof chosenTravel === "number" && chosenTravel >= 0
              ? chosenTravel
              : typeof proposedTravel === "number" && proposedTravel >= 0
                ? proposedTravel
                : 30;
          const datePart = actionStartDate[action.id];
          const timePart = actionStartTime[action.id];
          if (datePart) {
            const iso = timePart
              ? `${datePart}T${timePart}:00`
              : `${datePart}T09:00:00`;
            payload["startAt"] = new Date(iso).toISOString();
          }
        }
        const success = await executeApprovedAction(action, payload);
        const result = readActionResult(success.data.result);
        const { summary } = result;
        setActionStatuses((prev) => ({
          ...prev,
          [action.id]: { state: "success", message: summary },
        }));
        setActionHistory((prev) => [
          ...prev.slice(-6),
          {
            id: action.id,
            summary: action.summary,
            status: "success",
            message: summary,
          },
        ]);
        if (action.type === "book_appointment") {
          const { appointmentId } = result;
          if (
            appointmentId &&
            isExactAgentRecordVersion(success.receipt.version)
          ) {
            setLastBooked({
              appointmentId,
              message: summary,
              version: success.receipt.version,
            });
          }
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "The Agent action result could not be confirmed.";
        setActionStatuses((prev) => ({
          ...prev,
          [action.id]: { state: "error", message },
        }));
        setActionHistory((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            summary: `Action error: ${action.summary}`,
            status: "error",
            message,
          },
        ]);
      }
    },
    [
      actionPickedContacts,
      actionPickedAppointments,
      actionNotes,
      actionDurations,
      actionServices,
      actionTravel,
      actionStartDate,
      actionStartTime,
      actionReminderDate,
      actionReminderTime,
      actionReminderTitle,
      executeApprovedAction,
    ],
  );

  const handleUndoBooking = React.useCallback(async () => {
    if (!lastBooked) return;
    setUndoStatus({ state: "running" });
    try {
      const success = await executeApprovedAction(
        {
          id: `undo:${lastBooked.appointmentId}`,
          type: "cancel_appointment",
        },
        {
          appointmentId: lastBooked.appointmentId,
          expectedVersion: lastBooked.version,
        },
      );
      setUndoStatus({
        state: "success",
        message: readActionResult(success.data.result).summary,
      });
      setActionHistory((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          summary: "Undo booking",
          status: "success",
          message: "Appointment canceled",
        },
      ]);
      setLastBooked(null);
    } catch (error) {
      setUndoStatus({
        state: "error",
        message:
          error instanceof Error
            ? error.message
            : "The cancellation result could not be confirmed.",
      });
    }
  }, [executeApprovedAction, lastBooked]);

  return (
    <div className="space-y-4">
      <div className="rounded-3xl border border-slate-200 bg-white/90 p-6 shadow-xl shadow-slate-200/60 backdrop-blur">
        <header className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Stonegate Agent
            </h2>
            <p className="text-sm text-slate-500">
              Ask questions or request actions. The agent proposes changes and
              waits for your confirmation before executing.
            </p>
          </div>
        </header>

        <div
          className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900"
          role="note"
          aria-label="Current agent context and approval boundary"
        >
          <p className="font-semibold">
            Context: {defaultContextContact?.name ?? "No contact fixed"}
            {defaultContextProperty ? ` · ${defaultContextProperty.label}` : ""}
          </p>
          <p className="mt-1 text-sky-800">
            Answers are read-only. Any write appears below with its exact
            parameters and will run only after you confirm it.
          </p>
        </div>

        <div className="mt-5 flex h-[420px] flex-col rounded-2xl border border-slate-200 bg-white/95">
          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 text-sm">
            {messages.map((message) => (
              <div key={message.id} className="space-y-2">
                <div
                  className={cn(
                    "flex",
                    message.sender === "bot" ? "justify-start" : "justify-end",
                  )}
                >
                  <div
                    className={cn(
                      "max-w-[92%] rounded-xl px-3 py-2 leading-relaxed sm:max-w-[75%]",
                      message.sender === "bot"
                        ? "bg-slate-100 text-slate-700"
                        : "bg-primary-100 text-slate-900 shadow-md shadow-primary-900/20",
                    )}
                  >
                    {message.text}
                  </div>
                </div>
                {message.sender === "bot" && message.id === lastBotMessageId ? (
                  <div className="flex items-center">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleSpeak(message.text)}
                    >
                      Listen
                    </Button>
                  </div>
                ) : null}

                {message.booking ? (
                  <div className="space-y-2 rounded-xl border border-primary-50 bg-primary-50/60 px-3 py-2">
                    {message.booking.propertyLabel ? (
                      <div className="text-[11px] font-semibold text-primary-800">
                        Property: {message.booking.propertyLabel}
                      </div>
                    ) : null}
                    <div className="flex flex-wrap gap-3 text-xs text-slate-700">
                      {message.booking.suggestions.map((suggestion, idx) => {
                        const selected =
                          suggestion.selectedService ??
                          suggestion.services?.[0] ??
                          "junk_removal_primary";
                        return (
                          <div
                            key={`${message.id}-sugg-${idx}`}
                            className="flex items-center gap-2 rounded-lg border border-primary-100 bg-white px-2 py-1 shadow-sm"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                void handleBook(message.booking!, {
                                  ...suggestion,
                                  selectedService: selected,
                                })
                              }
                              disabled={bookingInFlight}
                              className="rounded-full border border-primary-200 bg-primary-50 px-3 py-1 font-semibold text-primary-800 transition hover:border-primary-300 hover:bg-primary-100 disabled:cursor-not-allowed disabled:opacity-60"
                              title={suggestion.reason}
                            >
                              {formatSlot(suggestion)}
                            </button>
                            <select
                              className="rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-700 focus:border-primary-400 focus:outline-none"
                              value={selected}
                              onChange={(e) => {
                                const next = e.target.value;
                                message.booking!.suggestions =
                                  message.booking!.suggestions.map((s, i) =>
                                    i === idx
                                      ? { ...s, selectedService: next }
                                      : s,
                                  );
                              }}
                            >
                              {(suggestion.services &&
                              suggestion.services.length
                                ? suggestion.services
                                : ["junk_removal_primary"]
                              ).map((svc) => (
                                <option key={svc} value={svc}>
                                  {formatServiceLabel(svc)}
                                </option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                    {bookingStatus.state !== "idle" ? (
                      <div className="text-[11px] text-slate-600">
                        {bookingStatus.state === "confirming" ? (
                          <span className="inline-flex items-center gap-2 text-amber-700">
                            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                            Booking {bookingStatus.label}...
                          </span>
                        ) : bookingStatus.state === "success" ? (
                          <span className="inline-flex items-center gap-2 text-emerald-700">
                            <span className="h-2 w-2 rounded-full bg-emerald-400" />
                            {bookingStatus.message}
                          </span>
                        ) : bookingStatus.state === "error" ? (
                          <span className="inline-flex items-center gap-2 text-rose-700">
                            <span className="h-2 w-2 rounded-full bg-rose-400" />
                            {bookingStatus.message}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {message.actions && message.actions.length ? (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                      Actions
                    </div>
                    {message.actions.map((action) => {
                      const reviewDetails = ACTION_REVIEW_DETAILS[action.type];
                      const temporaryBlocker = agentActionTemporaryBlocker(
                        action.type,
                      );
                      const status = actionStatuses[action.id]?.state ?? "idle";
                      const actionStatus = actionStatuses[action.id];
                      const statusMessage =
                        actionStatus && "message" in actionStatus
                          ? actionStatus.message
                          : undefined;
                      const requiresContact =
                        action.type === "send_text" ||
                        action.type === "book_appointment";
                      const hasContactId =
                        typeof action.payload?.["contactId"] === "string" &&
                        action.payload["contactId"].trim().length > 0;
                      const pickedId =
                        actionPickedContacts[action.id]?.id.trim() ?? "";
                      const hasPicked = pickedId.length > 0;
                      const needsContactPick =
                        requiresContact && !hasContactId && !hasPicked;
                      const requiresAppointment =
                        action.type === "cancel_appointment" ||
                        action.type === "reschedule_appointment";
                      const hasAppointmentId =
                        typeof action.payload["appointmentId"] === "string" &&
                        action.payload["appointmentId"].trim().length > 0;
                      const needsAppointmentPick =
                        requiresAppointment &&
                        !hasAppointmentId &&
                        !actionPickedAppointments[action.id];
                      return (
                        <div
                          key={action.id}
                          className="flex flex-col gap-2 rounded-lg border border-slate-100 bg-slate-50/80 px-2 py-2 text-xs text-slate-700"
                        >
                          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
                            <div className="font-semibold text-slate-800">
                              {action.summary}
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => void handleActionConfirm(action)}
                                disabled={
                                  status === "running" ||
                                  status === "success" ||
                                  Boolean(temporaryBlocker) ||
                                  needsContactPick ||
                                  needsAppointmentPick
                                }
                                className="rounded-full border border-primary-200 bg-primary-50 px-3 py-1 text-[11px] font-semibold text-primary-800 transition hover:border-primary-300 hover:bg-primary-100 disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {status === "running"
                                  ? "Working..."
                                  : status === "success"
                                    ? "Done"
                                    : status === "error"
                                      ? "Retry safely"
                                      : temporaryBlocker
                                        ? "Temporarily unavailable"
                                        : "Approve and execute"}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleActionDismiss(message.id, action.id)
                                }
                                disabled={status === "running"}
                                className="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Dismiss
                              </button>
                            </div>
                          </div>
                          <div className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[10px] leading-relaxed text-slate-600">
                            <span className="font-semibold text-slate-700">
                              Permission:
                            </span>{" "}
                            {reviewDetails.permission}
                            <span aria-hidden="true"> · </span>
                            <span className="font-semibold text-slate-700">
                              Effect:
                            </span>{" "}
                            {reviewDetails.effect}
                          </div>
                          {temporaryBlocker ? (
                            <div
                              role="status"
                              className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900"
                            >
                              {temporaryBlocker}
                            </div>
                          ) : null}
                          {requiresAppointment && !hasAppointmentId ? (
                            <div className="space-y-2 rounded-md border border-slate-200 bg-white px-2 py-2">
                              <div className="text-[11px] font-semibold text-slate-700">
                                Pick the exact appointment
                              </div>
                              <div className="flex flex-wrap gap-2">
                                {readAppointmentCandidates(
                                  action.payload["appointmentCandidates"],
                                ).map((candidate) => {
                                  const selected =
                                    actionPickedAppointments[action.id]?.id ===
                                    candidate.id;
                                  return (
                                    <button
                                      key={candidate.id}
                                      type="button"
                                      className={cn(
                                        "rounded-lg border px-3 py-2 text-left text-[11px] font-semibold transition",
                                        selected
                                          ? "border-primary-300 bg-primary-100 text-primary-900"
                                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
                                      )}
                                      onClick={() =>
                                        setActionPickedAppointments(
                                          (previous) => ({
                                            ...previous,
                                            [action.id]: candidate,
                                          }),
                                        )
                                      }
                                    >
                                      {formatAppointmentCandidate(candidate)}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : null}
                          {action.type === "book_appointment" ? (
                            <div className="grid gap-2 text-[11px] text-slate-600 sm:grid-cols-3">
                              {(() => {
                                const candidates = readContactCandidates(
                                  action.payload["contactCandidates"],
                                );
                                const hasContactId =
                                  typeof action.payload?.["contactId"] ===
                                    "string" &&
                                  action.payload["contactId"].trim().length > 0;
                                if (hasContactId || candidates.length === 0)
                                  return null;
                                const picked = actionPickedContacts[action.id];
                                if (!picked) {
                                  return (
                                    <div className="space-y-2 sm:col-span-3">
                                      <div className="text-[11px] font-semibold text-slate-700">
                                        Pick contact
                                      </div>
                                      <div className="flex flex-wrap gap-2">
                                        {candidates.map((candidate) => {
                                          const label =
                                            formatCandidateLabel(candidate) ||
                                            candidate.id;
                                          return (
                                            <button
                                              key={candidate.id ?? label}
                                              type="button"
                                              className={cn(
                                                "rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-slate-300",
                                              )}
                                              onClick={() =>
                                                setActionPickedContacts(
                                                  (prev) => ({
                                                    ...prev,
                                                    [action.id]: candidate,
                                                  }),
                                                )
                                              }
                                            >
                                              {label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                }
                                return (
                                  <div className="space-y-2 sm:col-span-3">
                                    <div className="text-[11px] text-slate-500">
                                      For: {formatCandidateLabel(picked)}
                                    </div>
                                    <details className="rounded-md border border-slate-200 bg-white px-2 py-2">
                                      <summary className="cursor-pointer select-none text-[11px] font-semibold text-slate-600">
                                        Change contact
                                      </summary>
                                      <div className="mt-2 flex flex-wrap gap-2">
                                        {candidates.map((candidate) => {
                                          const label =
                                            formatCandidateLabel(candidate) ||
                                            candidate.id;
                                          const isPicked =
                                            picked?.id &&
                                            candidate.id &&
                                            picked.id === candidate.id;
                                          return (
                                            <button
                                              key={candidate.id ?? label}
                                              type="button"
                                              className={cn(
                                                "rounded-full border px-3 py-1 text-[11px] font-semibold transition",
                                                isPicked
                                                  ? "border-primary-300 bg-primary-100 text-primary-900"
                                                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
                                              )}
                                              onClick={() =>
                                                setActionPickedContacts(
                                                  (prev) => ({
                                                    ...prev,
                                                    [action.id]: candidate,
                                                  }),
                                                )
                                              }
                                            >
                                              {label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </details>
                                  </div>
                                );
                              })()}
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Service
                                </span>
                                <select
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={
                                    actionServices[action.id] ??
                                    "junk_removal_primary"
                                  }
                                  onChange={(e) =>
                                    setActionServices((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                >
                                  {(readStringList(action.payload["services"])
                                    .length
                                    ? readStringList(action.payload["services"])
                                    : ["junk_removal_primary"]
                                  ).map((svc) => (
                                    <option key={svc} value={svc}>
                                      {svc.replace(/_/g, " ")}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Duration (min)
                                </span>
                                <input
                                  type="number"
                                  min={15}
                                  max={240}
                                  step={15}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionDurations[action.id] ?? 60}
                                  onChange={(e) =>
                                    setActionDurations((prev) => ({
                                      ...prev,
                                      [action.id]: Number(e.target.value),
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Travel buffer (min)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={180}
                                  step={10}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionTravel[action.id] ?? 30}
                                  onChange={(e) =>
                                    setActionTravel((prev) => ({
                                      ...prev,
                                      [action.id]: Number(e.target.value),
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Start date
                                </span>
                                <input
                                  type="date"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionStartDate[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionStartDate((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Start time
                                </span>
                                <input
                                  type="time"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionStartTime[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionStartTime((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1 sm:col-span-3">
                                <span className="font-semibold text-slate-700">
                                  Booking note (optional)
                                </span>
                                <textarea
                                  rows={2}
                                  className="w-full rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionNotes[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionNotes((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Add a short note for this booking"
                                />
                              </label>
                            </div>
                          ) : null}
                          {action.type === "reschedule_appointment" ? (
                            <div className="grid gap-2 text-[11px] text-slate-600 sm:grid-cols-3">
                              <label className="flex flex-col gap-1 sm:col-span-2">
                                <span className="font-semibold text-slate-700">
                                  New date
                                </span>
                                <input
                                  type="date"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionStartDate[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionStartDate((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Time
                                </span>
                                <input
                                  type="time"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionStartTime[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionStartTime((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Duration (min)
                                </span>
                                <input
                                  type="number"
                                  min={15}
                                  max={240}
                                  step={15}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionDurations[action.id] ?? 60}
                                  onChange={(e) =>
                                    setActionDurations((prev) => ({
                                      ...prev,
                                      [action.id]: Number(e.target.value),
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Travel buffer (min)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={180}
                                  step={5}
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionTravel[action.id] ?? 30}
                                  onChange={(e) =>
                                    setActionTravel((prev) => ({
                                      ...prev,
                                      [action.id]: Number(e.target.value),
                                    }))
                                  }
                                />
                              </label>
                            </div>
                          ) : null}
                          {action.type === "send_text" ? (
                            <div className="grid gap-2 text-[11px] text-slate-600">
                              {(() => {
                                const candidates = readContactCandidates(
                                  action.payload["contactCandidates"],
                                );
                                const hasContactId =
                                  typeof action.payload?.["contactId"] ===
                                    "string" &&
                                  action.payload["contactId"].trim().length > 0;
                                if (hasContactId || candidates.length === 0)
                                  return null;
                                const picked = actionPickedContacts[action.id];
                                if (!picked) {
                                  return (
                                    <div className="space-y-2">
                                      <div className="text-[11px] font-semibold text-slate-700">
                                        Pick contact
                                      </div>
                                      <div className="flex flex-wrap gap-2">
                                        {candidates.map((candidate) => {
                                          const label =
                                            formatCandidateLabel(candidate) ||
                                            candidate.id;
                                          return (
                                            <button
                                              key={candidate.id ?? label}
                                              type="button"
                                              className={cn(
                                                "rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-slate-300",
                                              )}
                                              onClick={() =>
                                                setActionPickedContacts(
                                                  (prev) => ({
                                                    ...prev,
                                                    [action.id]: candidate,
                                                  }),
                                                )
                                              }
                                            >
                                              {label}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                }
                                return (
                                  <details className="rounded-md border border-slate-200 bg-white px-2 py-2">
                                    <summary className="cursor-pointer select-none text-[11px] font-semibold text-slate-600">
                                      Change contact
                                    </summary>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                      {candidates.map((candidate) => {
                                        const label =
                                          formatCandidateLabel(candidate) ||
                                          candidate.id;
                                        const isPicked =
                                          picked?.id &&
                                          candidate.id &&
                                          picked.id === candidate.id;
                                        return (
                                          <button
                                            key={candidate.id ?? label}
                                            type="button"
                                            className={cn(
                                              "rounded-full border px-3 py-1 text-[11px] font-semibold transition",
                                              isPicked
                                                ? "border-primary-300 bg-primary-100 text-primary-900"
                                                : "border-slate-200 bg-white text-slate-700 hover:border-slate-300",
                                            )}
                                            onClick={() =>
                                              setActionPickedContacts(
                                                (prev) => ({
                                                  ...prev,
                                                  [action.id]: candidate,
                                                }),
                                              )
                                            }
                                          >
                                            {label}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </details>
                                );
                              })()}
                              {(() => {
                                const payloadLabel =
                                  typeof action.payload?.["contactLabel"] ===
                                  "string"
                                    ? action.payload["contactLabel"].trim()
                                    : "";
                                const pickedLabel = formatCandidateLabel(
                                  actionPickedContacts[action.id],
                                );
                                const label = payloadLabel.length
                                  ? payloadLabel
                                  : pickedLabel;
                                return label ? (
                                  <div className="text-[11px] text-slate-500">
                                    To: {label}
                                  </div>
                                ) : null;
                              })()}
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Text message (SMS)
                                </span>
                                <textarea
                                  rows={3}
                                  className="w-full resize-y rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px]"
                                  value={actionNotes[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionNotes((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Type the SMS you want to send"
                                />
                              </label>
                            </div>
                          ) : null}
                          {action.type === "create_reminder" ? (
                            <div className="grid gap-2 text-[11px] text-slate-600 sm:grid-cols-3">
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Due date
                                </span>
                                <input
                                  type="date"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionReminderDate[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionReminderDate((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Due time
                                </span>
                                <input
                                  type="time"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionReminderTime[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionReminderTime((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                />
                              </label>
                              <label className="flex flex-col gap-1">
                                <span className="font-semibold text-slate-700">
                                  Title
                                </span>
                                <input
                                  type="text"
                                  className="rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionReminderTitle[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionReminderTitle((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Call back"
                                />
                              </label>
                              <label className="flex flex-col gap-1 sm:col-span-3">
                                <span className="font-semibold text-slate-700">
                                  Notes (optional)
                                </span>
                                <textarea
                                  rows={2}
                                  className="w-full rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                  value={actionNotes[action.id] ?? ""}
                                  onChange={(e) =>
                                    setActionNotes((prev) => ({
                                      ...prev,
                                      [action.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Add context for the reminder"
                                />
                              </label>
                            </div>
                          ) : null}
                          {action.type === "add_contact_note" ? (
                            <div className="flex flex-col gap-1 text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-700">
                                Note (required)
                              </span>
                              <textarea
                                rows={3}
                                className="w-full rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                value={actionNotes[action.id] ?? ""}
                                onChange={(e) =>
                                  setActionNotes((prev) => ({
                                    ...prev,
                                    [action.id]: e.target.value,
                                  }))
                                }
                                placeholder="Add a note to this contact"
                              />
                            </div>
                          ) : null}
                          {action.type === "create_quote" ||
                          action.type === "create_task" ? (
                            <div className="flex flex-col gap-1 text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-700">
                                Add note (optional)
                              </span>
                              <textarea
                                rows={2}
                                className="w-full rounded-md border border-slate-200 px-2 py-1 text-[11px]"
                                value={actionNotes[action.id] ?? ""}
                                onChange={(e) =>
                                  setActionNotes((prev) => ({
                                    ...prev,
                                    [action.id]: e.target.value,
                                  }))
                                }
                                placeholder="Short note for this action"
                              />
                            </div>
                          ) : null}
                          {action.context?.appointmentStartAt ? (
                            <div className="text-[11px] text-slate-500">
                              Appointment:{" "}
                              {action.context.appointmentStartAt
                                ? new Date(
                                    action.context.appointmentStartAt,
                                  ).toLocaleString(undefined, {
                                    timeZone: TEAM_TIME_ZONE,
                                  })
                                : "Timing TBD"}
                            </div>
                          ) : null}
                          {status === "error" || status === "success" ? (
                            <div
                              className={`text-[11px] ${
                                status === "success"
                                  ? "text-emerald-700"
                                  : "text-rose-700"
                              }`}
                            >
                              {statusMessage ??
                                (status === "success"
                                  ? "Completed"
                                  : "Action failed")}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))}
            {lastBooked ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    Booked: {lastBooked.message}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleUndoBooking()}
                    disabled={undoStatus.state === "running"}
                    className="rounded-full border border-amber-300 bg-white px-2 py-1 text-[11px] font-semibold text-amber-800 hover:border-amber-400 disabled:opacity-60"
                  >
                    {undoStatus.state === "running"
                      ? "Canceling..."
                      : "Undo booking"}
                  </button>
                </div>
                {undoStatus.state === "error" ||
                undoStatus.state === "success" ? (
                  <div className="mt-1 text-[10px]">
                    {undoStatus.state === "success"
                      ? "Canceled."
                      : (undoStatus.message ?? "Undo failed")}
                  </div>
                ) : null}
              </div>
            ) : null}

            {actionHistory.length ? (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700">
                <div className="font-semibold text-slate-800">
                  Recent actions
                </div>
                <ul className="mt-1 space-y-1">
                  {actionHistory.slice(-5).map((entry) => (
                    <li
                      key={entry.id}
                      className="flex items-start justify-between gap-2"
                    >
                      <span>{entry.summary}</span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                          entry.status === "success"
                            ? "bg-emerald-100 text-emerald-700"
                            : entry.status === "error"
                              ? "bg-rose-100 text-rose-700"
                              : "bg-slate-100 text-slate-600",
                        )}
                      >
                        {entry.status}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div ref={endRef} />
          </div>

          <div className="border-t border-slate-200 px-4 py-3">
            <div className="mb-3 flex flex-wrap gap-2">
              {TEAM_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-600 transition hover:border-primary-300 hover:text-primary-700"
                  onClick={() => void handleSend(s)}
                >
                  {s}
                </button>
              ))}
            </div>

            <form
              onSubmit={handleSubmit}
              className="flex flex-wrap items-center gap-2"
            >
              <input
                type="text"
                aria-label="Message to Stonegate Agent"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type or talk..."
                className="min-w-0 basis-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 sm:flex-1 sm:basis-auto"
              />
              <Button
                type="button"
                size="sm"
                disabled={!supportsRecording}
                onClick={() => {
                  void handleMicToggle();
                }}
              >
                {supportsRecording
                  ? isRecording
                    ? "Stop"
                    : isTranscribing
                      ? "Working..."
                      : "Talk"
                  : "No mic"}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSending || isRecording || isTranscribing}
              >
                {isSending ? "Sending..." : "Send"}
              </Button>
            </form>
            {talkError ? (
              <p className="mt-2 text-xs text-rose-700">{talkError}</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
