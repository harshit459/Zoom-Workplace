/** Typed REST client for FastAPI backend endpoints. */

import type {
  AuthResponse,
  ChangePasswordRequest,
  ClaimWorkspaceResponse,
  LoginRequest,
  SignupRequest,
  StatusResponse,
  UpdateProfileRequest,
  UserResponse,
} from "@/types/auth";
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

// Always use relative same-origin /api/v1/* paths; next.config.ts rewrites them to the backend
// so host-only HttpOnly session cookies stay scoped to the frontend origin.
const API_BASE = "";

// Kept strictly in memory (never localStorage/sessionStorage) to limit XSS exposure.
let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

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
  const method = (init?.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };

  if (MUTATING_METHODS.has(method) && inMemoryCsrfToken && !headers["X-CSRF-Token"]) {
    headers["X-CSRF-Token"] = inMemoryCsrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: "include",
      headers,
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

function optionalWorkspaceHeader(): Record<string, string> {
  if (inMemoryCsrfToken) {
    try {
      return { "X-Workspace-Key": getOrCreateWorkspaceKey() };
    } catch {
      return {};
    }
  }
  return { "X-Workspace-Key": requireWorkspaceKey() };
}

export async function createInstantMeeting(
  payload: CreateInstantMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings", {
    method: "POST",
    headers: optionalWorkspaceHeader(),
    body: JSON.stringify(payload),
  });
}

export async function scheduleMeeting(
  payload: ScheduleMeetingRequest
): Promise<CreateMeetingResponse> {
  return request<CreateMeetingResponse>("/api/v1/meetings/schedule", {
    method: "POST",
    headers: optionalWorkspaceHeader(),
    body: JSON.stringify(payload),
  });
}

export async function listMeetings(
  filter: "all" | "upcoming" | "recent" = "all",
  limit = 20
): Promise<MeetingListResponse> {
  return request<MeetingListResponse>(`/api/v1/meetings?filter=${filter}&limit=${limit}`, {
    headers: optionalWorkspaceHeader(),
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

// ---------- Account Authentication (Hybrid Mode) ----------

export async function signup(payload: SignupRequest): Promise<AuthResponse> {
  const res = await request<AuthResponse>("/api/v1/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  setCsrfToken(res.csrf_token);
  return res;
}

export async function login(payload: LoginRequest): Promise<AuthResponse> {
  const res = await request<AuthResponse>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  setCsrfToken(res.csrf_token);
  return res;
}

export async function logout(): Promise<StatusResponse> {
  const res = await request<StatusResponse>("/api/v1/auth/logout", {
    method: "POST",
  });
  setCsrfToken(null);
  return res;
}

export async function getMe(): Promise<AuthResponse> {
  const res = await request<AuthResponse>("/api/v1/auth/me", {
    method: "GET",
  });
  setCsrfToken(res.csrf_token);
  return res;
}

export async function updateProfile(payload: UpdateProfileRequest): Promise<UserResponse> {
  return request<UserResponse>("/api/v1/auth/me", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function changePassword(payload: ChangePasswordRequest): Promise<AuthResponse> {
  const res = await request<AuthResponse>("/api/v1/auth/change-password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  setCsrfToken(res.csrf_token);
  return res;
}

export async function claimWorkspace(confirm: boolean): Promise<ClaimWorkspaceResponse> {
  return request<ClaimWorkspaceResponse>("/api/v1/auth/claim-workspace", {
    method: "POST",
    headers: { "X-Workspace-Key": requireWorkspaceKey() },
    body: JSON.stringify({ confirm }),
  });
}
