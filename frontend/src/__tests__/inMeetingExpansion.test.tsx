import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ChatPanel } from "@/components/meeting-room/ChatPanel";
import { ControlToolbar } from "@/components/meeting-room/ControlToolbar";
import { HostControls } from "@/components/meeting-room/HostControls";
import { InviteModal } from "@/components/meeting-room/InviteModal";
import { MeetingSettingsModal } from "@/components/meeting-room/MeetingSettingsModal";
import { ParticipantsPanel } from "@/components/meeting-room/ParticipantsPanel";
import { MeetingDetail } from "@/components/dashboard/MeetingDetail";
import { MeetingList } from "@/components/dashboard/MeetingList";
import type { ChatMessagePublic, MeetingSummary, ParticipantPublic } from "@/types/meeting";

function makeMeeting(status: MeetingSummary["status"]): MeetingSummary {
  return {
    id: "m-1",
    meeting_code: "1234567890",
    invite_token: "tok-abc",
    invite_url: "http://localhost:3000/join/tok-abc",
    title: "Sprint Retro",
    description: null,
    meeting_type: "instant",
    status,
    host_display_name: "Host Alice",
    scheduled_start_at: null,
    duration_minutes: 30,
    started_at: "2026-12-12T10:00:00Z",
    ended_at: status === "ended" ? "2026-12-12T10:30:00Z" : null,
    last_activity_at: "2026-12-12T10:30:00Z",
    participant_count: 1,
    created_at: "2026-12-12T10:00:00Z",
  };
}

const PARTICIPANTS: ParticipantPublic[] = [
  { id: "p-1", display_name: "Host Alice", is_host: true, is_muted: false, is_video_on: true },
  { id: "p-2", display_name: "Guest Bob", is_host: false, is_muted: false, is_video_on: true },
];

describe("In-Meeting UX Expansion & Terminal Meeting Restrictions", () => {
  it("renders Zoom-style ChatPanel recipient dropdown, info popover, host menu, and sends messages", () => {
    const onSend = vi.fn(() => true);
    const onSelectTarget = vi.fn();
    const onUpdateChatPermission = vi.fn(async () => {});
    const messages: ChatMessagePublic[] = [
      {
        id: "msg-1",
        meeting_id: "m-1",
        sender_id: "p-2",
        sender_name: "Guest Bob",
        sender_is_host: false,
        recipient_id: null,
        recipient_name: null,
        content: "Public hello",
        created_at: "2026-12-12T10:05:00Z",
      },
      {
        id: "msg-2",
        meeting_id: "m-1",
        sender_id: "p-2",
        sender_name: "Guest Bob",
        sender_is_host: false,
        recipient_id: "p-1",
        recipient_name: "Host Alice",
        content: "Private hello",
        created_at: "2026-12-12T10:06:00Z",
      },
    ];

    const { rerender } = render(
      <ChatPanel
        open
        messages={messages}
        participants={PARTICIPANTS}
        selfId="p-1"
        isHost
        chatPermission="everyone_and_direct"
        activeTargetId="everyone"
        unreadByThread={{ "p-2": 1 }}
        wsConnected
        onSelectTarget={onSelectTarget}
        onSendMessage={onSend}
        onUpdateChatPermission={onUpdateChatPermission}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText("Public hello")).toBeTruthy();
    expect(screen.queryByText("Private hello")).toBeNull();

    // Open "Who can see your messages?" info popover
    fireEvent.click(screen.getByRole("button", { name: /Who can see your messages\?/i }));
    expect(screen.getByRole("dialog", { name: "Message visibility information" })).toBeTruthy();

    // Open host More chat options menu and update permission
    fireEvent.click(screen.getByRole("button", { name: "More chat options" }));
    expect(screen.getByRole("menuitemradio", { name: "No one" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Host and co-hosts" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Everyone" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Everyone and anyone directly" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Host and co-hosts" }));
    expect(onUpdateChatPermission).toHaveBeenCalledWith("host_only");

    // Open "To: Meeting Group Chat" dropdown and select Guest Bob
    fireEvent.click(
      screen.getByRole("button", { name: /Select chat recipient\. Current: Meeting Group Chat/i })
    );
    expect(screen.getByRole("listbox", { name: "Chat recipients" })).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: /Guest Bob/i }));
    expect(onSelectTarget).toHaveBeenCalledWith("p-2");

    const input = screen.getByPlaceholderText("Type message here ...");
    fireEvent.change(input, { target: { value: "Hello everyone" } });
    fireEvent.submit(input.closest("form")!);
    expect(onSend).toHaveBeenCalledWith(null, "Hello everyone");

    // Switch to private thread with Guest Bob
    rerender(
      <ChatPanel
        open
        messages={messages}
        participants={PARTICIPANTS}
        selfId="p-1"
        isHost
        chatPermission="everyone_and_direct"
        activeTargetId="p-2"
        unreadByThread={{}}
        wsConnected
        onSelectTarget={onSelectTarget}
        onSendMessage={onSend}
        onUpdateChatPermission={onUpdateChatPermission}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText("Private hello")).toBeTruthy();
    expect(screen.queryByText("Public hello")).toBeNull();
    const dmInput = screen.getByPlaceholderText("Message Guest Bob (Privately)");
    fireEvent.change(dmInput, { target: { value: "Secret reply" } });
    fireEvent.submit(dmInput.closest("form")!);
    expect(onSend).toHaveBeenCalledWith("p-2", "Secret reply");
  });

  it("toggles Show Chat Previews from the Chat toolbar dropdown", () => {
    const onToggleChatPreviews = vi.fn();
    render(
      <ControlToolbar
        meeting={makeMeeting("active")}
        isMuted={false}
        isVideoOn
        isHost
        isScreenSharing={false}
        isBackgroundBlurred={false}
        showSelfView
        livekitEnabled={false}
        isMediaReady={false}
        participantCount={2}
        participantsOpen={false}
        chatOpen={false}
        showChatPreviews
        unreadChatCount={1}
        handRaised={false}
        audioDevices={[]}
        speakerDevices={[]}
        videoDevices={[]}
        selectedAudioDeviceId=""
        selectedSpeakerDeviceId=""
        selectedVideoDeviceId=""
        hostBusy={false}
        onToggleMute={vi.fn()}
        onToggleVideo={vi.fn()}
        onToggleBlur={vi.fn()}
        onToggleShowSelfView={vi.fn()}
        onSelectAudioDevice={vi.fn()}
        onSelectSpeakerDevice={vi.fn()}
        onSelectVideoDevice={vi.fn()}
        onOpenVideoEffects={vi.fn()}
        onToggleParticipants={vi.fn()}
        onToggleChat={vi.fn()}
        onToggleChatPreviews={onToggleChatPreviews}
        onSendReaction={vi.fn()}
        onToggleRaiseHand={vi.fn()}
        onToggleScreenShare={vi.fn()}
        onUpdateSettings={vi.fn(async () => {})}
        onMuteAll={vi.fn(async () => {})}
        onLeaveMeeting={vi.fn()}
        onEndMeetingForAll={vi.fn(async () => {})}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Chat options" }));
    const item = screen.getByRole("menuitemcheckbox", { name: "Show Chat Previews" });
    expect(item.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(item);
    expect(onToggleChatPreviews).toHaveBeenCalledTimes(1);
  });

  it("opens Participants ^ menu, Mute All confirmation dialog, and Invite modal", () => {
    const onOpenInvite = vi.fn();
    const onCopyInviteLink = vi.fn();
    const onMuteAll = vi.fn(async () => {});

    render(
      <>
        <ControlToolbar
          meeting={makeMeeting("active")}
          isMuted={false}
          isVideoOn
          isHost
          isScreenSharing={false}
          isBackgroundBlurred={false}
          showSelfView
          livekitEnabled={false}
          isMediaReady={false}
          participantCount={2}
          participantsOpen
          chatOpen={false}
          showChatPreviews
          unreadChatCount={0}
          handRaised={false}
          audioDevices={[]}
          speakerDevices={[]}
          videoDevices={[]}
          selectedAudioDeviceId=""
          selectedSpeakerDeviceId=""
          selectedVideoDeviceId=""
          hostBusy={false}
          onToggleMute={vi.fn()}
          onToggleVideo={vi.fn()}
          onToggleBlur={vi.fn()}
          onToggleShowSelfView={vi.fn()}
          onSelectAudioDevice={vi.fn()}
          onSelectSpeakerDevice={vi.fn()}
          onSelectVideoDevice={vi.fn()}
          onOpenVideoEffects={vi.fn()}
          onOpenInvite={onOpenInvite}
          onCopyInviteLink={onCopyInviteLink}
          onToggleParticipants={vi.fn()}
          onToggleChat={vi.fn()}
          onToggleChatPreviews={vi.fn()}
          onSendReaction={vi.fn()}
          onToggleRaiseHand={vi.fn()}
          onToggleScreenShare={vi.fn()}
          onUpdateSettings={vi.fn(async () => {})}
          onMuteAll={onMuteAll}
          onLeaveMeeting={vi.fn()}
          onEndMeetingForAll={vi.fn(async () => {})}
        />
        <ParticipantsPanel
          open
          participants={PARTICIPANTS}
          selfId="p-1"
          isHost
          inviteUrl="http://localhost:3000/join/tok-abc"
          allowUnmute
          hostBusy={false}
          onClose={vi.fn()}
          onMuteParticipant={vi.fn(async () => {})}
          onRemoveParticipant={vi.fn(async () => {})}
          onOpenInvite={onOpenInvite}
          onMuteAll={onMuteAll}
        />
        <InviteModal
          open
          meetingTitle="Sprint Retro"
          meetingCode="1234567890"
          inviteUrl="http://localhost:3000/join/tok-abc"
          onClose={vi.fn()}
        />
      </>
    );

    // Participants ^ caret menu
    fireEvent.click(screen.getByRole("button", { name: "Participants options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Invite..." }));
    expect(onOpenInvite).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Participants options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy invite link" }));
    expect(onCopyInviteLink).toHaveBeenCalledTimes(1);

    // Mute All confirmation dialog
    fireEvent.click(screen.getByRole("button", { name: "Mute All" }));
    expect(
      screen.getByRole("dialog", { name: "Mute all current and new participants" })
    ).toBeTruthy();
    const allowCheckbox = screen.getByRole("checkbox", {
      name: "Allow participants to unmute themselves",
    }) as HTMLInputElement;
    expect(allowCheckbox.checked).toBe(true);
    fireEvent.click(allowCheckbox);
    expect(allowCheckbox.checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onMuteAll).toHaveBeenCalledWith(false);

    // Invite modal content
    expect(screen.getByRole("dialog", { name: "Invite people to join meeting" })).toBeTruthy();
    expect(screen.getByText("123 456 7890")).toBeTruthy();
    expect(screen.getByText("http://localhost:3000/join/tok-abc")).toBeTruthy();
  });

  it("supports the Surprised (😮) reaction and floating Lower hand pill", () => {
    const onSendReaction = vi.fn();
    const onToggleRaiseHand = vi.fn();

    render(
      <ControlToolbar
        meeting={makeMeeting("active")}
        isMuted={false}
        isVideoOn
        isHost={false}
        isScreenSharing={false}
        isBackgroundBlurred={false}
        showSelfView
        livekitEnabled={false}
        isMediaReady={false}
        participantCount={2}
        participantsOpen={false}
        chatOpen={false}
        showChatPreviews
        unreadChatCount={0}
        handRaised
        audioDevices={[]}
        speakerDevices={[]}
        videoDevices={[]}
        selectedAudioDeviceId=""
        selectedSpeakerDeviceId=""
        selectedVideoDeviceId=""
        hostBusy={false}
        onToggleMute={vi.fn()}
        onToggleVideo={vi.fn()}
        onToggleBlur={vi.fn()}
        onToggleShowSelfView={vi.fn()}
        onSelectAudioDevice={vi.fn()}
        onSelectSpeakerDevice={vi.fn()}
        onSelectVideoDevice={vi.fn()}
        onOpenVideoEffects={vi.fn()}
        onToggleParticipants={vi.fn()}
        onToggleChat={vi.fn()}
        onToggleChatPreviews={vi.fn()}
        onSendReaction={onSendReaction}
        onToggleRaiseHand={onToggleRaiseHand}
        onToggleScreenShare={vi.fn()}
        onUpdateSettings={vi.fn(async () => {})}
        onMuteAll={vi.fn(async () => {})}
        onLeaveMeeting={vi.fn()}
        onEndMeetingForAll={vi.fn(async () => {})}
      />
    );

    // Floating Lower hand pill visible when handRaised=true
    const lowerPill = screen.getByRole("button", { name: "Lower hand" });
    fireEvent.click(lowerPill);
    expect(onToggleRaiseHand).toHaveBeenCalledTimes(1);

    // React popover includes 😮 (Surprised)
    fireEvent.click(screen.getByRole("button", { name: "React" }));
    fireEvent.click(screen.getByRole("button", { name: "Surprised" }));
    expect(onSendReaction).toHaveBeenCalledWith("😮");
  });

  it("displays HostControls security toggles, Turn all off, Share submenu, and single Mute All action", () => {
    const onMuteAll = vi.fn(async () => {});
    const onEnd = vi.fn(async () => {});
    const onUpdateSettings = vi.fn(async () => {});
    render(
      <HostControls
        meeting={makeMeeting("active")}
        onUpdateSettings={onUpdateSettings}
        onMuteAll={onMuteAll}
        onEndMeetingForAll={onEnd}
        busy={false}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Host tools/i }));
    expect(screen.queryByRole("button", { name: "Mute All" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Lock meeting" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ is_locked: true });

    fireEvent.click(screen.getByRole("button", { name: "Turn all off" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({
      allow_unmute: false,
      allow_video: false,
      allow_screen_share: false,
      allow_reactions: false,
      chat_permission: "no_one",
    });

    // Navigate into Share > submenu and back
    fireEvent.click(screen.getByRole("button", { name: /Share/i }));
    fireEvent.click(screen.getByRole("switch", { name: "Allow participants to share screen" }));
    expect(onUpdateSettings).toHaveBeenCalledWith({ allow_screen_share: false });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));

    fireEvent.click(screen.getByText("Mute All Participants"));
    expect(onMuteAll).toHaveBeenCalledTimes(1);
  });

  it("opens Host tools Share submenu from Share ^ toolbar menu", () => {
    render(
      <ControlToolbar
        meeting={makeMeeting("active")}
        isMuted={false}
        isVideoOn
        isHost
        isScreenSharing={false}
        isBackgroundBlurred={false}
        showSelfView
        livekitEnabled={false}
        isMediaReady={false}
        participantCount={2}
        participantsOpen={false}
        chatOpen={false}
        showChatPreviews
        unreadChatCount={0}
        handRaised={false}
        audioDevices={[]}
        speakerDevices={[]}
        videoDevices={[]}
        selectedAudioDeviceId=""
        selectedSpeakerDeviceId=""
        selectedVideoDeviceId=""
        hostBusy={false}
        onToggleMute={vi.fn()}
        onToggleVideo={vi.fn()}
        onToggleBlur={vi.fn()}
        onToggleShowSelfView={vi.fn()}
        onSelectAudioDevice={vi.fn()}
        onSelectSpeakerDevice={vi.fn()}
        onSelectVideoDevice={vi.fn()}
        onOpenVideoEffects={vi.fn()}
        onToggleParticipants={vi.fn()}
        onToggleChat={vi.fn()}
        onToggleChatPreviews={vi.fn()}
        onSendReaction={vi.fn()}
        onToggleRaiseHand={vi.fn()}
        onToggleScreenShare={vi.fn()}
        onUpdateSettings={vi.fn(async () => {})}
        onMuteAll={vi.fn(async () => {})}
        onLeaveMeeting={vi.fn()}
        onEndMeetingForAll={vi.fn(async () => {})}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Share options" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Host tools for share" }));
    expect(
      screen.getByRole("switch", { name: "Allow participants to share screen" })
    ).toBeTruthy();
  });

  it("renders unified dark MeetingSettingsModal tabs and video toggles", () => {
    const onToggleMirrorVideo = vi.fn();
    const onToggleShowSelfView = vi.fn();
    const onToggleHideNonVideo = vi.fn();
    const onSelectEffect = vi.fn();

    render(
      <MeetingSettingsModal
        open
        initialTab="video"
        audioDevices={[]}
        speakerDevices={[]}
        videoDevices={[]}
        selectedAudioDeviceId=""
        selectedSpeakerDeviceId=""
        selectedVideoDeviceId=""
        mirrorVideo
        showSelfView
        hideNonVideo={false}
        currentEffect={{ mode: "none" }}
        livekitEnabled={false}
        onSelectAudioDevice={vi.fn()}
        onSelectSpeakerDevice={vi.fn()}
        onSelectVideoDevice={vi.fn()}
        onToggleMirrorVideo={onToggleMirrorVideo}
        onToggleShowSelfView={onToggleShowSelfView}
        onToggleHideNonVideo={onToggleHideNonVideo}
        onSelectEffect={onSelectEffect}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole("dialog", { name: "Meeting settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Mirror my video" }));
    expect(onToggleMirrorVideo).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("switch", { name: "Hide Self View" }));
    expect(onToggleShowSelfView).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("switch", { name: "Hide non-video participants" }));
    expect(onToggleHideNonVideo).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Background" }));
    fireEvent.click(screen.getByRole("button", { name: "Blur" }));
    expect(onSelectEffect).toHaveBeenCalledWith({ mode: "blur" });

    fireEvent.click(screen.getByRole("button", { name: "Audio" }));
    expect(screen.getByRole("button", { name: "Test Speaker" })).toBeTruthy();
  });

  it("hides Copy Invitation, Copy ID, Start, and Join for ended/expired/cancelled meetings and allows Delete", () => {
    const onDelete = vi.fn(async () => {});
    for (const status of ["ended", "expired", "cancelled"] as const) {
      const meeting = makeMeeting(status);
      const { unmount } = render(
        <>
          <MeetingList
            upcoming={[]}
            recent={[meeting]}
            loading={false}
            error={null}
            onRetry={vi.fn()}
            onScheduleClick={vi.fn()}
            onCancelMeeting={vi.fn(async () => {})}
            onDeleteMeeting={onDelete}
          />
          <MeetingDetail
            meeting={meeting}
            onCancelMeeting={vi.fn(async () => {})}
            onDeleteMeeting={onDelete}
          />
        </>
      );

      expect(screen.queryByRole("button", { name: /Copy/i })).toBeNull();
      expect(screen.queryByRole("link", { name: /^(Start|Join)$/i })).toBeNull();
      expect(screen.queryByText(/123 456 7890/)).toBeNull();
      expect(
        screen.getByText(/Invitation links and join actions are disabled for terminal meetings/i)
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Delete Sprint Retro" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
      unmount();
    }
  });
});
