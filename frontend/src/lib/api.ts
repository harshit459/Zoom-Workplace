/** Typed REST client for FastAPI backend endpoints. */

import type {
  ApiErrorDetail,
  CancelMeetingResponse,
  CreateInstantMeetingRequest,
  CreateMeetingResponse,
  EndMeetingResponse,
  JoinMeetingRequest,
  JoinMeetingResponse,
  MeetingListResponse,
  MeetingLookupResponse,
  MuteAllResponse,
  ParticipantPublic,
  RemoveParticipantResponse,
  ScheduleMeetingRequest,
} from "@/types/meeting";
import { getHostSecret, getOrCreateWorkspaceKey, normalizeCode } from "@/lib/storage";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch {
    throw new ApiClientError(0, "NETWORK_ERROR", "Unable to reach the meeting server. Please check your connection.");
  }

  if (!response.ok) {
    let code = "UNKNOWN_ERROR";
    let message = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: ApiErrorDetail | string };
      if (body.detail && typeof body.detail === "object") {
        code = body.detail.code || code;
        message = body.detail.message || message;
      } else if (typeof body.detail === "string") {
        message = body.detail;
      }
    } catch {
      // Non-JSON error body
    }
    throw new ApiClientError(response.status, code, message);
  }

  return (await response.json()) as T;
}

export async function createInstantMeeting(
  payload: CreateInstantMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings", {
    method: "POST",
    headers: { "X-Workspace-Key": getOrCreateWorkspaceKey() },
    body: JSON.stringify(payload),
  });
}

export async function scheduleMeeting(
  payload: ScheduleMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings/schedule", {
    method: "POST",
    headers: { "X-Workspace-Key": getOrCreateWorkspaceKey() },
    body: JSON.stringify(payload),
  });
}

export async function listMeetings(
  filter: "all" | "upcoming" | "recent" = "all",
  limit = 20
): Promise<MeetingListResponse> {
  return request<MeetingListResponse>(`/api/v1/meetings?filter=${filter}&limit=${limit}`, {
    headers: { "X-Workspace-Key": getOrCreateWorkspaceKey() },
  });
}

export async function lookupMeeting(
  identifier: string,
  hostSecret?: string | null
): Promise<MeetingLookupResponse> {
  const initialHeaders: Record<string, string> = {};
  if (hostSecret) {
    initialHeaders["X-Host-Secret"] = hostSecret;
  }
  const initial = await request<MeetingLookupResponse>(
    `/api/v1/meetings/lookup?identifier=${encodeURIComponent(identifier)}`,
    { headers: initialHeaders }
  );

  // If identifier was an invite_token (or secret wasn't passed), check localStorage by meeting_code
  if (!hostSecret && initial.status === "scheduled" && !initial.can_join) {
    const storedSecret = getHostSecret(initial.meeting_code);
    if (storedSecret) {
      return request<MeetingLookupResponse>(
        `/api/v1/meetings/lookup?identifier=${encodeURIComponent(identifier)}`,
        { headers: { "X-Host-Secret": storedSecret } }
      );
    }
  }

  return initial;
}

export async function joinMeeting(
  meetingCode: string,
  payload: JoinMeetingRequest,
  hostSecret?: string | null
): Promise<JoinMeetingResponse> {
  const code = normalizeCode(meetingCode);
  const headers: Record<string, string> = {};
  const secret = hostSecret ?? getHostSecret(code);
  if (secret) {
    headers["X-Host-Secret"] = secret;
  }
  return request<JoinMeetingResponse>(`/api/v1/meetings/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

export async function cancelScheduledMeeting(meetingCode: string): Promise<CancelMeetingResponse> {
  const code = normalizeCode(meetingCode);
  const secret = getHostSecret(code);
  const headers: Record<string, string> = {};
  if (secret) {
    headers["X-Host-Secret"] = secret;
  }
  return request<CancelMeetingResponse>(`/api/v1/meetings/${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers,
  });
}

export async function muteAllParticipants(
  meetingCode: string,
  participantToken: string
): Promise<MuteAllResponse> {
  const code = normalizeCode(meetingCode);
  return request<MuteAllResponse>(`/api/v1/meetings/${encodeURIComponent(code)}/mute-all`, {
    method: "POST",
    headers: { Authorization: `Bearer ${participantToken}` },
  });
}

export async function muteParticipant(
  meetingCode: string,
  participantId: string,
  participantToken: string
): Promise<ParticipantPublic> {
  const code = normalizeCode(meetingCode);
  return request<ParticipantPublic>(
    `/api/v1/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(participantId)}/mute`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    }
  );
}

export async function removeParticipant(
  meetingCode: string,
  participantId: string,
  participantToken: string
): Promise<RemoveParticipantResponse> {
  const code = normalizeCode(meetingCode);
  return request<RemoveParticipantResponse>(
    `/api/v1/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(participantId)}/remove`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    }
  );
}

export async function endMeeting(
  meetingCode: string,
  participantToken: string
): Promise<EndMeetingResponse> {
  const code = normalizeCode(meetingCode);
  return request<EndMeetingResponse>(`/api/v1/meetings/${encodeURIComponent(code)}/end`, {
    method: "POST",
    headers: { Authorization: `Bearer ${participantToken}` },
  });
}
