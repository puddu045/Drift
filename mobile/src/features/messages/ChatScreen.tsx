import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { MaterialIcons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { LanguagePickerModal } from "@/components/LanguagePickerModal";
import { ScreenContainer } from "@/components/ScreenContainer";
import { SendButton } from "@/components/SendButton";
import { useSession } from "@/features/auth/SessionProvider";
import { blockUser, unblockUser } from "@/features/blocks/api";
import {
  cachedInbox,
  clearBadge,
  preloadInbox,
} from "@/features/connections/preload";
import { getPublicProfile, PublicProfile } from "@/features/profile/api";
import {
  emitTyping,
  joinConversation,
  leaveConversation,
  onReconnect,
  onRealtimeEvent,
} from "@/features/realtime/socket";
import type {
  MessageCreatedEvent,
  MessageDeliveredEvent,
  MessageReadEvent,
  TypingEvent,
} from "@/features/realtime/events";
import { REALTIME_EVENTS } from "@/features/realtime/events";
import { reportTarget } from "@/features/thoughts/api";
import { REPORT_REASONS } from "@/features/thoughts/reportReasons";
import { useTranslation } from "@/i18n";
import { ApiError } from "@/lib/api";
import { generateClientId } from "@/lib/clientId";
import { confirmAction } from "@/lib/confirm";
import { useTranslatable } from "@/lib/useTranslatable";
import { colors, spacing, typography } from "@/theme";

import { cachedMessages, loadMessages } from "./preload";
import { setActiveConversation, clearActiveConversation } from "./activeConversation";
import {
  markConversationRead,
  Message,
  ReplyToPreview,
  sendMessage,
  translateMessage,
} from "./api";

type Status = "sending" | "sent" | "delivered" | "read" | "failed";
type ChatMessage = Message & { clientId?: string; status: Status };

// Never downgraded — a later event can only move a message's status
// forward (sending → sent → delivered → read), since delivery/read
// confirmations can arrive in either order relative to the REST response.
const STATUS_RANK: Record<Status, number> = {
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 0,
};
function mergeStatus(previous: Status, next: Status): Status {
  return STATUS_RANK[next] >= STATUS_RANK[previous] ? next : previous;
}

function statusFromServer(
  message: Message,
  userId: string | undefined,
): Status {
  if (message.senderId !== userId) return "sent";
  if (message.readAt) return "read";
  if (message.deliveredAt) return "delivered";
  return "sent";
}

const TYPING_EXPIRY_MS = 5000;
const TYPING_EMIT_THROTTLE_MS = 2000;

export function ChatScreen({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const { t } = useTranslation();
  const requestVersion = useRef(0);
  const { session } = useSession();
  const userId = session?.user.id;
  const inbox = userId ? cachedInbox(userId) : undefined;
  const peerId = inbox?.connections.find(
    (c) => c.conversationId === conversationId,
  )?.otherUserId;
  const cachedPeer = peerId ? inbox?.profiles[peerId] : undefined;
  const [resolved, setResolved] = useState<{
    key: string;
    profile: PublicProfile;
  }>();
  const key = userId + "/" + conversationId;
  const peer =
    cachedPeer ?? (resolved?.key === key ? resolved.profile : undefined);
  const otherUserId = peerId ?? peer?.userId ?? null;
  const [isBlocked, setIsBlocked] = useState(
    () =>
      inbox?.connections.find((c) => c.conversationId === conversationId)
        ?.isBlocked ?? false,
  );
  useEffect(() => {
    if (!userId || cachedPeer) return;
    let active = true;
    async function load(id: string) {
      const data = await preloadInbox(id);
      const other =
        data.connections.find((c) => c.conversationId === conversationId)
          ?.otherUserId ?? data.summaries[conversationId]?.otherUserId;
      if (!other) return;
      const profile = data.profiles[other] ?? (await getPublicProfile(other));
      if (active) setResolved({ key, profile });
    }
    void load(userId).catch(() => {});
    return () => {
      active = false;
    };
  }, [userId, conversationId, cachedPeer, key]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    if (!userId) return [];
    const cached = cachedMessages(userId, conversationId);
    return cached
      ? cached.map((m) => ({ ...m, status: statusFromServer(m, userId) }))
      : [];
  });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  // Only one message's translate icon is ever revealed at a time — tapping
  // a different message collapses whichever one was open before.
  const [revealedKey, setRevealedKey] = useState<string | undefined>(undefined);

  const refresh = useCallback(
    (force = false) => {
      if (!userId) return;
      const version = ++requestVersion.current;
      loadMessages(userId, conversationId, force)
        .then((items) => {
          if (version !== requestVersion.current) return;
          setMessages((prev) => {
            // Keep any not-yet-confirmed optimistic sends that a full refetch
            // wouldn't know about yet — everything else comes from the server.
            const pendingLocal = prev.filter(
              (m) => m.status === "sending" || m.status === "failed",
            );
            const fromServer: ChatMessage[] = items.map((m) => ({
              ...m,
              status: statusFromServer(m, userId),
            }));
            return [
              ...fromServer,
              ...pendingLocal.filter(
                (p) => !fromServer.some((m) => m.clientId === p.clientId),
              ),
            ];
          });
        })
        .catch(() => {});
    },
    [conversationId, userId],
  );

  useFocusEffect(
    useCallback(() => {
      refresh();
      // Clears this chat's unread badge, then refreshes the cached inbox so
      // the Connections tab bar badge — and this screen's own blocked-status
      // check below — don't rely on stale data. Historical/initial load and
      // a manual-refresh fallback stay on REST; live updates while this
      // screen is open come from the socket subscriptions below.
      if (userId) {
        // Clears the badge instantly instead of waiting on the REST round
        // trip below to land — that round trip is still what persists the
        // read state server-side and resyncs everything else.
        clearBadge(userId, conversationId);
        markConversationRead(conversationId)
          .then(() => preloadInbox(userId, true))
          .then((data) => {
            setIsBlocked(
              data.connections.find((c) => c.conversationId === conversationId)
                ?.isBlocked ?? false,
            );
          })
          .catch(() => {});
      }
      return () => {
        requestVersion.current++;
      };
    }, [refresh, conversationId, userId]),
  );

  // Joins this conversation's room for the lifetime of the screen (it's a
  // stack route — mount/unmount already tracks "is this chat open" without
  // needing focus/blur) and subscribes to its live events. A dropped/absent
  // socket is never fatal here: REST send/fetch/markRead above keep working
  // regardless, and the next refresh() catches up on anything missed.
  useEffect(() => {
    if (!userId) return;
    void joinConversation(conversationId);
    setActiveConversation(conversationId);

    const unsubscribers = [
      onRealtimeEvent<MessageCreatedEvent>(
        REALTIME_EVENTS.messageCreated,
        (event) => {
          if (event.conversationId !== conversationId) return;
          setMessages((prev) => {
            const idx = prev.findIndex(
              (m) =>
                (event.clientId && m.clientId === event.clientId) ||
                m.id === event.id,
            );
            const status: Status = event.senderId === userId ? "sent" : "sent";
            if (idx === -1) {
              const incoming: ChatMessage = {
                id: event.id,
                conversationId: event.conversationId,
                senderId: event.senderId,
                text: event.text,
                createdAt: event.createdAt,
                deliveredAt: null,
                readAt: null,
                replyTo: event.replyTo ?? null,
                clientId: event.clientId,
                status,
              };
              const next = [...prev, incoming];
              next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
              return next;
            }
            const next = prev.slice();
            next[idx] = {
              ...next[idx],
              id: event.id,
              text: event.text,
              createdAt: event.createdAt,
              status: mergeStatus(next[idx].status, status),
            };
            return next;
          });
          if (event.senderId !== userId && userId) {
            clearBadge(userId, conversationId);
            markConversationRead(conversationId).catch(() => {});
          }
        },
      ),
      onRealtimeEvent<MessageDeliveredEvent>(
        REALTIME_EVENTS.messageDelivered,
        (event) => {
          if (event.conversationId !== conversationId) return;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === event.messageId
                ? {
                    ...m,
                    deliveredAt: event.deliveredAt,
                    status: mergeStatus(m.status, "delivered"),
                  }
                : m,
            ),
          );
        },
      ),
      onRealtimeEvent<MessageReadEvent>(
        REALTIME_EVENTS.messageRead,
        (event) => {
          if (
            event.conversationId !== conversationId ||
            event.readerId === userId
          )
            return;
          setMessages((prev) =>
            prev.map((m) =>
              m.senderId === userId && m.createdAt <= event.readAt
                ? {
                    ...m,
                    readAt: event.readAt,
                    status: mergeStatus(m.status, "read"),
                  }
                : m,
            ),
          );
        },
      ),
      onRealtimeEvent<TypingEvent>(REALTIME_EVENTS.typingStarted, (event) => {
        if (event.conversationId !== conversationId || event.userId === userId)
          return;
        setPeerTyping(true);
      }),
      onRealtimeEvent<TypingEvent>(REALTIME_EVENTS.typingStopped, (event) => {
        if (event.conversationId !== conversationId || event.userId === userId)
          return;
        setPeerTyping(false);
      }),
      // The room rejoin after a reconnect happens automatically inside
      // joinConversation's own bookkeeping (see socket.ts) — this covers
      // the other half: anything the DB received while this socket was
      // down, which only a REST refetch can recover.
      onReconnect(refresh),
    ];

    return () => {
      leaveConversation(conversationId);
      clearActiveConversation(conversationId);
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [conversationId, userId, refresh]);

  // Safety-net expiry — covers a dropped typing.stopped (e.g. the peer's
  // app backgrounds mid-type) so the indicator never gets stuck on.
  useEffect(() => {
    if (!peerTyping) return;
    const timer = setTimeout(() => setPeerTyping(false), TYPING_EXPIRY_MS);
    return () => clearTimeout(timer);
  }, [peerTyping]);

  const lastTypingEmitRef = useRef(0);
  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const onChangeText = (value: string) => {
    setText(value);
    if (isBlocked) return;
    const now = Date.now();
    if (
      value.trim() &&
      now - lastTypingEmitRef.current > TYPING_EMIT_THROTTLE_MS
    ) {
      emitTyping(conversationId, true);
      lastTypingEmitRef.current = now;
    }
    clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = setTimeout(() => {
      emitTyping(conversationId, false);
      lastTypingEmitRef.current = 0;
    }, TYPING_EXPIRY_MS);
  };
  useEffect(() => () => clearTimeout(typingStopTimerRef.current), []);

  const sendWithClientId = (body: string, clientId: string, replyTo?: ReplyToPreview) => {
    setMessages((prev) => [
      ...prev,
      {
        id: clientId,
        conversationId,
        senderId: userId!,
        text: body,
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        readAt: null,
        replyTo: replyTo ?? null,
        clientId,
        status: "sending",
      },
    ]);
    sendMessage(conversationId, body, clientId, replyTo?.id)
      .then((real) => {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.clientId === clientId);
          if (idx === -1) return prev;
          const next = prev.slice();
          next[idx] = {
            ...real,
            clientId,
            status: mergeStatus(
              next[idx].status === "sending" ? "sent" : next[idx].status,
              statusFromServer(real, userId),
            ),
          };
          return next;
        });
      })
      .catch(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientId === clientId ? { ...m, status: "failed" } : m,
          ),
        );
      });
  };

  const onSend = async () => {
    const body = text.trim();
    if (!body || !userId) return;
    const replyTo: ReplyToPreview | undefined = replyTarget
      ? { id: replyTarget.id, senderId: replyTarget.senderId, text: replyTarget.text }
      : undefined;
    setText("");
    setReplyTarget(null);
    clearTimeout(typingStopTimerRef.current);
    emitTyping(conversationId, false);
    lastTypingEmitRef.current = 0;
    setSending(true);
    try {
      sendWithClientId(body, generateClientId(), replyTo);
    } finally {
      setSending(false);
    }
  };

  // Swipe-to-reply — a message still "sending" has only a local clientId,
  // not a real server id yet, so it can't be referenced as a replyToId.
  const onReply = (message: ChatMessage) => {
    if (message.status === "sending") return;
    setReplyTarget(message);
  };

  const onRetry = (message: ChatMessage) => {
    if (!message.clientId) return;
    setMessages((prev) =>
      prev.map((m) =>
        m.clientId === message.clientId ? { ...m, status: "sending" } : m,
      ),
    );
    sendMessage(conversationId, message.text, message.clientId, message.replyTo?.id)
      .then((real) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientId === message.clientId
              ? {
                  ...real,
                  clientId: message.clientId,
                  status: statusFromServer(real, userId),
                }
              : m,
          ),
        );
      })
      .catch(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientId === message.clientId ? { ...m, status: "failed" } : m,
          ),
        );
      });
  };

  const onReportChat = async (reason: string) => {
    if (!otherUserId) return;
    setReporting(false);
    const confirmed = await confirmAction(
      "Report this chat?",
      `Reason: ${reason}. This can't be undone.`,
      "Report",
    );
    if (!confirmed) return;
    try {
      await reportTarget("profile", otherUserId, reason);
      setActionMessage("Report sent.");
    } catch (err) {
      setActionMessage(
        err instanceof ApiError ? err.message : "Could not send the report.",
      );
    }
  };

  const onBlockUser = async () => {
    if (!otherUserId) return;
    const confirmed = await confirmAction(
      "Block this user?",
      "You won’t be able to message each other until you unblock them. You can still see this conversation, and unblock them later from your profile.",
      "Block",
    );
    if (!confirmed) return;
    await blockUser(otherUserId);
    setIsBlocked(true);
    if (userId) void preloadInbox(userId, true).catch(() => {});
  };

  const onUnblockUser = async () => {
    if (!otherUserId) return;
    await unblockUser(otherUserId);
    setIsBlocked(false);
    if (userId) void preloadInbox(userId, true).catch(() => {});
  };

  const listRef = useRef<FlatList<ChatMessage>>(null);

  // Only one bubble shows a status line — once it's superseded by a newer
  // one, repeating "Read"/"Delivered" under every older bubble is just
  // noise (a failed send is the exception, always shown, since each one
  // needs its own retry tap). It's normally the last message I sent, but
  // if that one hasn't been read yet, keep showing "Read" on whichever
  // earlier message last earned it instead of visibly regressing to
  // "Sent"/"Delivered" the instant a new message goes out — it only moves
  // on once the new message is itself read.
  const statusKey = useMemo(() => {
    const mine = messages.filter((m) => m.senderId === userId);
    if (mine.length === 0) return undefined;
    const last = mine[mine.length - 1];
    if (last.status === "read" || last.status === "failed") return last.clientId ?? last.id;
    for (let i = mine.length - 2; i >= 0; i--) {
      if (mine[i].status === "read") return mine[i].clientId ?? mine[i].id;
    }
    return last.clientId ?? last.id;
  }, [messages, userId]);

  return (
    <ScreenContainer background="haze">
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          style={styles.backTarget}
          onPress={() =>
            router.canGoBack()
              ? router.back()
              : router.replace("/(tabs)/connections")
          }
          accessibilityLabel={t("common.back")}
        >
          <Text style={styles.back}>‹</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!otherUserId}
          style={styles.peerTarget}
          onPress={() =>
            otherUserId &&
            router.push({
              pathname: "/profiles/[userId]",
              params: { userId: otherUserId },
            })
          }
        >
          <Avatar
            name={peer?.displayName}
            photoUrl={peer?.photoUrl}
            size={38}
          />
          <Text numberOfLines={1} style={styles.peerName}>
            {peer?.displayName ?? t("connections.someone")}
          </Text>
        </Pressable>
        {otherUserId && (
          <View style={styles.headerActions}>
            <Pressable
              onPress={() => setReporting((v) => !v)}
              accessibilityLabel="Report this chat"
            >
              <Text style={styles.headerActionLabel}>Report</Text>
            </Pressable>
            {isBlocked ? (
              <Pressable
                onPress={onUnblockUser}
                accessibilityLabel="Unblock this user"
              >
                <Text style={styles.headerActionLabel}>Unblock</Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={onBlockUser}
                accessibilityLabel="Block this user"
              >
                <Text
                  style={[styles.headerActionLabel, styles.headerActionDanger]}
                >
                  Block
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {isBlocked && (
        <Text style={styles.blockedNote}>
          You can’t message each other right now.
        </Text>
      )}
      {!isBlocked && peerTyping && (
        <Text style={styles.typingNote}>
          {(peer?.displayName ?? t("connections.someone")) + " is typing…"}
        </Text>
      )}

      {reporting && (
        <View style={styles.reportReasons}>
          {REPORT_REASONS.map((reason) => (
            <Pressable
              key={reason}
              style={styles.reportReasonPill}
              onPress={() => onReportChat(reason)}
            >
              <Text style={styles.reportReasonLabel}>{reason}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {actionMessage && (
        <Text style={styles.actionMessage}>{actionMessage}</Text>
      )}

      <FlatList
        ref={listRef}
        style={styles.list}
        data={messages}
        keyExtractor={(item) => item.clientId ?? item.id}
        contentContainerStyle={styles.listContent}
        onContentSizeChange={(_width, height) =>
          // Scrolls to the exact height this callback just reported,
          // rather than scrollToEnd()'s own (separately timed) content
          // measurement — the two could disagree by exactly one message's
          // height if a second render/layout pass is still in flight,
          // which is what left the newest bubble partly hidden.
          listRef.current?.scrollToOffset({ offset: height, animated: true })
        }
        renderItem={({ item }) => {
          const key = item.clientId ?? item.id;
          return (
            <MessageBubble
              message={item}
              isMine={item.senderId === session?.user.id}
              showStatus={key === statusKey}
              conversationId={conversationId}
              viewerId={userId}
              peerName={peer?.displayName ?? t("connections.someone")}
              revealed={key === revealedKey}
              onToggleReveal={() => setRevealedKey((prev) => (prev === key ? undefined : key))}
              onRetry={onRetry}
              onReply={onReply}
            />
          );
        }}
      />

      {replyTarget && (
        <View style={styles.replyBar}>
          <View style={styles.replyBarAccent} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={styles.replyBarName}>
              {replyTarget.senderId === userId ? "You" : (peer?.displayName ?? t("connections.someone"))}
            </Text>
            <Text numberOfLines={1} style={styles.replyBarText}>{replyTarget.text}</Text>
          </View>
          <Pressable onPress={() => setReplyTarget(null)} accessibilityLabel="Cancel reply">
            <MaterialIcons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={onChangeText}
          placeholder={isBlocked ? "Messaging is unavailable" : "Message..."}
          placeholderTextColor={colors.textSecondary}
          editable={!isBlocked}
        />
        <SendButton
          onPress={onSend}
          disabled={isBlocked || sending || !text.trim()}
        />
      </View>
    </ScreenContainer>
  );
}

// The library stacks this underneath the swipeable's own content, which
// is mostly transparent outside the bubble itself (right- or left-
// aligned, not full width) — rendering a plain, always-opaque icon here
// let it show through that transparent space at all times, not just mid-
// swipe. Driving its own opacity off `progress` (0 at rest, 1 once fully
// open) is what actually keeps it hidden until the user drags it into
// view, independent of whatever the content happens to cover.
function ReplyActionIndicator({ progress }: { progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ opacity: Math.min(progress.value, 1) }));
  return (
    <Animated.View style={[styles.replyActionTarget, style]}>
      <MaterialIcons name="reply" size={20} color={colors.textSecondary} />
    </Animated.View>
  );
}

function ReplyQuote({ replyTo, isMineBubble, viewerId, peerName }: {
  replyTo: Message["replyTo"];
  isMineBubble: boolean;
  viewerId: string | undefined;
  peerName: string;
}) {
  if (!replyTo) return null;
  const who = replyTo.senderId === viewerId ? "You" : peerName;
  return (
    <View style={[styles.replyQuote, isMineBubble ? styles.replyQuoteMine : styles.replyQuoteTheirs]}>
      <Text numberOfLines={1} style={[styles.replyQuoteName, isMineBubble && styles.replyQuoteNameMine]}>
        {who}
      </Text>
      <Text numberOfLines={1} style={[styles.replyQuoteText, isMineBubble && styles.replyQuoteTextMine]}>
        {replyTo.text ?? "Original message deleted"}
      </Text>
    </View>
  );
}

function MessageBubble({
  message,
  isMine,
  showStatus,
  conversationId,
  viewerId,
  peerName,
  revealed,
  onToggleReveal,
  onRetry,
  onReply,
}: {
  message: ChatMessage;
  isMine: boolean;
  showStatus: boolean;
  conversationId: string;
  viewerId: string | undefined;
  peerName: string;
  revealed: boolean;
  onToggleReveal: () => void;
  onRetry: (message: ChatMessage) => void;
  onReply: (message: ChatMessage) => void;
}) {
  const translation = useTranslatable(() =>
    translateMessage(conversationId, message.id),
  );
  const swipeableRef = useRef<SwipeableMethods>(null);

  // WhatsApp's own swipe-to-reply is swipe-right only (regardless of
  // which side the bubble is on) — matched here rather than also wiring a
  // left-swipe action with no agreed meaning of its own.
  const swipeToReply = (children: React.ReactNode) => (
    <ReanimatedSwipeable
      ref={swipeableRef}
      enabled={message.status !== "sending"}
      friction={2}
      leftThreshold={36}
      overshootLeft={false}
      renderLeftActions={(progress) => <ReplyActionIndicator progress={progress} />}
      onSwipeableOpen={() => {
        onReply(message);
        // Closing from onSwipeableWillOpen (before the open animation has
        // actually settled) interrupted it mid-flight and left the panel
        // visually stuck half-open — the reply arrow kept showing next to
        // messages that were never actually being swiped. Deferring by a
        // tick lets the open transition finish first.
        setTimeout(() => swipeableRef.current?.close(), 0);
      }}
    >
      {children}
    </ReanimatedSwipeable>
  );

  if (isMine) {
    return swipeToReply(
      <View style={styles.mineWrap}>
        <View style={[styles.bubble, styles.bubbleMine]}>
          <ReplyQuote replyTo={message.replyTo} isMineBubble viewerId={viewerId} peerName={peerName} />
          <Text style={[styles.bubbleText, styles.myText]}>{message.text}</Text>
        </View>
        {message.status === "failed" ? (
          <Pressable
            onPress={() => onRetry(message)}
            accessibilityLabel="Retry sending this message"
          >
            <Text style={styles.statusFailed}>Failed · tap to retry</Text>
          </Pressable>
        ) : showStatus ? (
          <Text style={styles.statusLabel}>{STATUS_LABEL[message.status]}</Text>
        ) : null}
      </View>,
    );
  }

  return swipeToReply(
    <View style={styles.theirsWrap}>
      <View style={styles.theirsRow}>
        <Pressable
          style={[styles.bubble, styles.bubbleTheirs]}
          onPress={onToggleReveal}
        >
          <ReplyQuote replyTo={message.replyTo} isMineBubble={false} viewerId={viewerId} peerName={peerName} />
          <Text style={styles.bubbleText}>
            {translation.text ?? message.text}
          </Text>
        </Pressable>
        {revealed && (
          <Pressable
            style={styles.translateIconButton}
            onPress={translation.toggle}
            disabled={translation.loading}
            accessibilityLabel={
              translation.loading
                ? "Translating…"
                : translation.showingTranslation
                  ? "Show original"
                  : "Translate"
            }
          >
            {translation.loading ? (
              <ActivityIndicator size="small" color={colors.textSecondary} />
            ) : (
              <MaterialIcons name="translate" size={16} color="#234A74" />
            )}
          </Pressable>
        )}
      </View>
      {translation.error && (
        <Text style={styles.translateError}>{translation.error}</Text>
      )}

      {translation.needsLanguage && (
        <LanguagePickerModal
          selected={null}
          onCancel={translation.dismissLanguagePrompt}
          onSelect={translation.onLanguageChosen}
        />
      )}
    </View>,
  );
}

const STATUS_LABEL: Record<Status, string> = {
  sending: "Sending…",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "",
};

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    minHeight: 56,
  },
  backTarget: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  peerTarget: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    gap: spacing.sm,
    alignItems: "center",
  },
  peerName: {
    flex: 1,
    fontSize: typography.size.md,
    color: colors.textPrimary,
    fontWeight: "600",
  },
  back: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    fontWeight: typography.weight.semibold,
    color: colors.textPrimary,
  },
  headerActions: {
    flexDirection: "row",
    gap: spacing.md,
  },
  headerActionLabel: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
    color: colors.textSecondary,
  },
  headerActionDanger: {
    color: colors.danger,
  },
  reportReasons: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  reportReasonPill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  reportReasonLabel: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
  },
  blockedNote: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.danger,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  typingNote: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  actionMessage: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xs,
    color: colors.textSecondary,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.sm,
  },
  bubble: {
    maxWidth: "80%",
    borderRadius: 16,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginBottom: spacing.xs,
  },
  bubbleMine: {
    alignSelf: "flex-end",
    backgroundColor: "#354E76",
    borderBottomRightRadius: 6,
    marginBottom: 0,
  },
  bubbleTheirs: {
    flexShrink: 1,
    minWidth: 0,
    marginBottom: 0,
    backgroundColor: "#FFFCFA",
    borderBottomLeftRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.7)",
  },
  myText: { color: "white" },
  bubbleText: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.textPrimary,
  },
  mineWrap: {
    alignSelf: "flex-end",
    alignItems: "flex-end",
    marginBottom: spacing.xs,
  },
  statusLabel: {
    fontFamily: typography.fontFamily,
    fontSize: 10,
    color: colors.textSecondary,
    marginTop: 2,
  },
  statusFailed: {
    fontFamily: typography.fontFamily,
    fontSize: 10,
    color: colors.danger,
    marginTop: 2,
  },
  theirsWrap: {
    alignSelf: "stretch",
    marginBottom: spacing.xs,
  },
  theirsRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 6,
  },
  translateIconButton: {
    flexShrink: 0,
    padding: 4,
  },
  translateError: {
    fontFamily: typography.fontFamily,
    fontSize: 10,
    color: colors.danger,
  },
  replyActionTarget: {
    width: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  replyQuote: {
    borderRadius: 10,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    marginBottom: 6,
    borderLeftWidth: 3,
  },
  replyQuoteMine: {
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    borderLeftColor: "rgba(255, 255, 255, 0.5)",
  },
  replyQuoteTheirs: {
    backgroundColor: "rgba(21, 33, 59, 0.06)",
    borderLeftColor: "#234A74",
  },
  replyQuoteName: {
    fontFamily: typography.fontFamily,
    fontSize: 11,
    fontWeight: typography.weight.semibold,
    color: "#234A74",
  },
  replyQuoteNameMine: {
    color: "rgba(255, 255, 255, 0.85)",
  },
  replyQuoteText: {
    fontFamily: typography.fontFamily,
    fontSize: 12,
    color: colors.textSecondary,
  },
  replyQuoteTextMine: {
    color: "rgba(255, 255, 255, 0.75)",
  },
  replyBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: "#FFFCFA",
  },
  replyBarAccent: {
    width: 3,
    alignSelf: "stretch",
    borderRadius: 2,
    backgroundColor: "#234A74",
  },
  replyBarName: {
    fontFamily: typography.fontFamily,
    fontSize: 12,
    fontWeight: typography.weight.semibold,
    color: "#234A74",
  },
  replyBarText: {
    fontFamily: typography.fontFamily,
    fontSize: 12,
    color: colors.textSecondary,
  },
  inputRow: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    alignItems: "center",
  },
  input: {
    flex: 1,
    minHeight: 44,
    backgroundColor: "#FFFCFA",
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: "rgba(21, 33, 59, 0.3)",
    paddingHorizontal: spacing.md,
    color: colors.textPrimary,
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
  },
});
