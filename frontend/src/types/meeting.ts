/** Exact TypeScript interfaces mirroring backend/app/schemas/meeting.py */

export type MeetingType = "instant" | "scheduled";
export type MeetingStatus = "scheduled" | "active" | "ended" | "expired" | "cancelled";
export type ChatPermission = "no_one" | "host_only" | "everyone" | "everyone_and_direct";

export interface MeetingSummary {
  id: string;
  meeting_code: string;
  invite_token: string;
  invite_url: string;
  title: string;
  description: string | null;
  meeting_type: MeetingType;
  status: MeetingStatus;
  host_display_name: string;
  scheduled_start_at: string | null;
  duration_minutes: number;
  started_at: string | null;
  ended_at: string | null;
  last_activity_at: string;
  created_at: string;
  participant_count: number;
  is_locked?: boolean;
  waiting_room_enabled?: boolean;
  chat_permission?: ChatPermission;
  allow_screen_share?: boolean;
  allow_reactions?: boolean;
  allow_unmute?: boolean;
  allow_video?: boolean;
  allow_rename?: boolean;
}

export interface CreateInstantMeetingRequest {
  title?: string | null;
  host_display_name: string;
}

export interface ScheduleMeetingRequest {
  title: string;
  description?: string | null;
  host_display_name: string;
  scheduled_start_at: string;
  duration_minutes: number;
  waiting_room_enabled?: boolean;
  allow_unmute?: boolean;
  allow_video?: boolean;
  allow_screen_share?: boolean;
  allow_rename?: boolean;
  chat_permission?: ChatPermission;
}

export interface CreateMeetingResponse {
  meeting: MeetingSummary;
  host_secret: string;
}

export interface MeetingListResponse {
  upcoming: MeetingSummary[];
  recent: MeetingSummary[];
}

export interface MeetingLookupResponse {
  id: string;
  meeting_code: string;
  invite_token: string;
  title: string;
  description: string | null;
  meeting_type: MeetingType;
  status: MeetingStatus;
  host_display_name: string;
  scheduled_start_at: string | null;
  duration_minutes: number;
  participant_count: number;
  can_join: boolean;
  join_blocked_reason: string | null;
}

export interface JoinMeetingRequest {
  display_name: string;
  client_session_id: string;
  initial_muted: boolean;
  initial_video_on: boolean;
  /** Server-issued proof of possession; required to reclaim an existing client_session_id. */
  rejoin_token?: string | null;
  /** Random per-attempt ID, reused verbatim on retries of the same attempt (idempotency). */
  join_attempt_id: string;
  /** Random tab-scoped secret proving a first join (and retries of a lost first join). */
  initial_join_secret?: string | null;
}

export interface ParticipantPublic {
  id: string;
  display_name: string;
  is_host: boolean;
  is_muted: boolean;
  is_video_on: boolean;
}

export interface LiveKitJoinInfo {
  enabled: boolean;
  url: string | null;
  token: string | null;
}

export interface JoinMeetingResponse {
  meeting: MeetingSummary;
  participant: ParticipantPublic;
  participant_status?: "waiting" | "joined";
  participant_token: string;
  /** Present only when the server minted a new rejoin credential; null means keep the current one. */
  rejoin_token: string;
  livekit: LiveKitJoinInfo;
  participants: ParticipantPublic[];
}

export interface MeetingSettingsResponse {
  is_locked: boolean;
  waiting_room_enabled: boolean;
  chat_permission: ChatPermission;
  allow_screen_share: boolean;
  allow_reactions: boolean;
  allow_unmute: boolean;
  allow_video: boolean;
  allow_rename: boolean;
}

export type UpdateMeetingSettingsRequest = Partial<MeetingSettingsResponse>;

export interface ChatMessagePublic {
  id: string;
  meeting_id: string;
  sender_id: string;
  sender_name: string;
  sender_is_host: boolean;
  recipient_id: string | null;
  recipient_name: string | null;
  content: string;
  created_at: string;
}

export interface CancelMeetingResponse {
  status: "cancelled";
}

export interface ApiErrorDetail {
  code: string;
  message: string;
}

export interface MuteAllResponse {
  muted_count: number;
}

export interface RemoveParticipantResponse {
  removed_participant_id: string;
}

export interface EndMeetingResponse {
  status: "ended";
  ended_at: string;
}

export type MeetingTerminalReason = "left" | "removed" | "ended" | "unauthorized";

export type ServerWsEvent =
  | {
      type: "room_state";
      payload: {
        meeting: MeetingSummary;
        participants: ParticipantPublic[];
        raised_hand_ids?: string[];
        chat_history?: ChatMessagePublic[];
        waiting_participants?: ParticipantPublic[];
      };
    }
  | {
      type: "waiting_room";
      payload: { meeting: MeetingSummary };
    }
  | {
      type: "participant_waiting";
      payload: { participant: ParticipantPublic };
    }
  | {
      type: "admitted";
      payload: {
        participant: ParticipantPublic;
        livekit: LiveKitJoinInfo;
        participants: ParticipantPublic[];
      };
    }
  | {
      type: "participant_joined";
      payload: { participant: ParticipantPublic };
    }
  | {
      type: "participant_updated";
      payload: { participant: ParticipantPublic };
    }
  | {
      type: "participant_left";
      payload: { participant_id: string; reason: "left" | "disconnected" | "removed" };
    }
  | {
      type: "host_muted_all";
      payload: { by_host_name: string };
    }
  | {
      type: "force_mute";
      payload: { by_host_name: string };
    }
  | {
      type: "kicked";
      payload: { reason: string };
    }
  | {
      type: "meeting_ended";
      payload: { ended_at: string };
    }
  | {
      type: "chat_message";
      payload: { message: ChatMessagePublic };
    }
  | {
      type: "reaction";
      payload: { id: string; sender_id: string; sender_name: string; emoji: string };
    }
  | {
      type: "hand_state_updated";
      payload: { participant_id: string; hand_raised: boolean };
    }
  | {
      type: "meeting_settings_updated";
      payload: { settings: MeetingSettingsResponse };
    }
  | {
      type: "error";
      payload: { code: string; message: string };
    }
  | {
      type: "pong";
      payload: Record<string, never>;
    };

export type ClientWsEvent =
  | { type: "auth"; payload: { token: string; client_session_id?: string } }
  | { type: "ping"; payload: Record<string, never> }
  | { type: "media_state_update"; payload: { is_muted: boolean; is_video_on: boolean } }
  | { type: "chat_message"; payload: { recipient_id: string | null; content: string } }
  | { type: "reaction"; payload: { emoji: string } }
  | { type: "raise_hand"; payload: { raised: boolean } }
  | { type: "leave_meeting"; payload: Record<string, never> };
