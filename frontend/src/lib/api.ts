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
  MeetingSettingsResponse,
  MuteAllResponse,
  ParticipantPublic,
  RemoveParticipantResponse,
  ScheduleMeetingRequest,
  UpdateMeetingSettingsRequest,
} from "@/types/meeting";
import {
  getOrCreateWorkspaceKey,
  getWorkspaceKeyForJoin,
  normalizeCode,
  WorkspaceStorageError,
} from "@/lib/storage";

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

function requireWorkspaceKey(): string {
  try {
    return getOrCreateWorkspaceKey();
  } catch (err) {
    const message =
      err instanceof WorkspaceStorageError
        ? err.message
        : "Workspace storage is unavailable in this browser.";
    throw new ApiClientError(0, "WORKSPACE_UNAVAILABLE", message);
  }
}

export async function createInstantMeeting(
  payload: CreateInstantMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings", {
    method: "POST",
    headers: { "X-Workspace-Key": requireWorkspaceKey() },
    body: JSON.stringify(payload),
  });
}

export async function scheduleMeeting(
  payload: ScheduleMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings/schedule", {
    method: "POST",
    headers: { "X-Workspace-Key": requireWorkspaceKey() },
    body: JSON.stringify(payload),
  });
}

export async function listMeetings(
  filter: "all" | "upcoming" | "recent" = "all",
  limit = 20
): Promise<MeetingListResponse> {
  return request<MeetingListResponse>(`/api/v1/meetings?filter=${filter}&limit=${limit}`, {
    headers: { "X-Workspace-Key": requireWorkspaceKey() },
  });
}

export async function lookupMeeting(
  identifier: string,
  hostSecret?: string | null
): Promise<MeetingLookupResponse> {
  const headers: Record<string, string> = {};
  if (hostSecret) {
    headers["X-Host-Secret"] = hostSecret;
  }
  return request<MeetingLookupResponse>(
    `/api/v1/meetings/lookup?identifier=${encodeURIComponent(identifier)}`,
    { headers }
  );
}

export async function joinMeeting(
  meetingCode: string,
  payload: JoinMeetingRequest,
  hostSecret?: string | null
): Promise<JoinMeetingResponse> {
  const code = normalizeCode(meetingCode);
  const headers: Record<string, string> = {};
  if (hostSecret) {
    headers["X-Host-Secret"] = hostSecret;
  }
  // Required by the server. Identifies this browser profile (not a person) so a participant
  // removed by the host cannot rejoin from the same profile; see getWorkspaceKeyForJoin.
  headers["X-Workspace-Key"] = getWorkspaceKeyForJoin();
  return request<JoinMeetingResponse>(`/api/v1/meetings/${encodeURIComponent(code)}/join`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
}

export async function cancelScheduledMeeting(
  meetingCode: string,
  hostSecret: string | null
): Promise<CancelMeetingResponse> {
  const code = normalizeCode(meetingCode);
  const headers: Record<string, string> = {};
  if (hostSecret) {
    headers["X-Host-Secret"] = hostSecret;
  }
  return request<CancelMeetingResponse>(`/api/v1/meetings/${encodeURIComponent(code)}`, {
    method: "DELETE",
    headers,
  });
}

export async function deleteEndedMeeting(
  meetingCode: string,
  hostSecret?: string | null
): Promise<{ status: string }> {
  const code = normalizeCode(meetingCode);
  const headers: Record<string, string> = {};
  const workspaceKey = getOrCreateWorkspaceKey();
  headers["X-Workspace-Key"] = workspaceKey;
  if (hostSecret) {
    headers["X-Host-Secret"] = hostSecret;
  }
  return request<{ status: string }>(`/api/v1/meetings/${encodeURIComponent(code)}/history`, {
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

export async function updateMeetingSettings(
  meetingCode: string,
  settings: UpdateMeetingSettingsRequest,
  participantToken: string
): Promise<MeetingSettingsResponse> {
  const code = normalizeCode(meetingCode);
  return request<MeetingSettingsResponse>(
    `/api/v1/meetings/${encodeURIComponent(code)}/settings`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${participantToken}` },
      body: JSON.stringify(settings),
    }
  );
}

export async function admitParticipant(
  meetingCode: string,
  participantId: string,
  participantToken: string
): Promise<ParticipantPublic> {
  const code = normalizeCode(meetingCode);
  return request<ParticipantPublic>(
    `/api/v1/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(participantId)}/admit`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    }
  );
}

export async function lowerParticipantHand(
  meetingCode: string,
  participantId: string,
  participantToken: string
): Promise<ParticipantPublic> {
  const code = normalizeCode(meetingCode);
  return request<ParticipantPublic>(
    `/api/v1/meetings/${encodeURIComponent(code)}/participants/${encodeURIComponent(participantId)}/lower-hand`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    }
  );
}

export async function lowerAllHands(
  meetingCode: string,
  participantToken: string
): Promise<{ lowered_count: number }> {
  const code = normalizeCode(meetingCode);
  return request<{ lowered_count: number }>(
    `/api/v1/meetings/${encodeURIComponent(code)}/lower-all-hands`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${participantToken}` },
    }
  );
}
