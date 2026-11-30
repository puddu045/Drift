import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";

import { Card } from "@/components/Card";
import { ScreenContainer } from "@/components/ScreenContainer";
import { useSession } from "@/features/auth/SessionProvider";
import { cachedInbox, markNotificationRead } from "@/features/connections/preload";
import type { NotificationCreatedEvent } from "@/features/realtime/events";
import { REALTIME_EVENTS } from "@/features/realtime/events";
import { onRealtimeEvent } from "@/features/realtime/socket";
import { colors, spacing, typography } from "@/theme";

import { listNotifications, markNotificationsRead, Notification } from "./api";

// Only these types show in the tray — chat messages have their own badge on
// the Connections tab instead (see (tabs)/_layout.tsx) and would otherwise
// double up as both a tray item and a chat badge.
const TRAY_TYPES: Notification["type"][] = [
  "reaction",
  "reply",
  "connection_request",
  "connection_accepted",
  "destiny_ready",
];

function labelFor(item: Notification): string {
  if (item.type === "reaction") {
    const who = item.lastActorName ?? "Someone";
    return item.extraCount > 0
      ? `${who} and others reacted to your thought`
      : `${who} reacted to your thought`;
  }
  if (item.type === "reply") {
    const who = item.lastActorName ?? "Someone";
    return item.extraCount > 0
      ? `${who} and others replied to your thought`
      : `${who} replied to your thought`;
  }
  if (item.type === "connection_request")
    return "You have a new connection request";
  if (item.type === "connection_accepted")
    return "Your connection request was accepted";
  if (item.payload.event === "requested") return "Your Destiny match would like to connect";
  if (item.payload.event === "matched") return "Two paths have crossed in Destiny";
  if (item.payload.event === "connected") return "You both chose to connect in Destiny";
  return "Your daily Destiny question is ready";
}

const icons: Record<Notification["type"], keyof typeof Ionicons.glyphMap> = {
  reaction: "heart-outline",
  reply: "chatbubble-outline",
  message: "mail-outline",
  connection_request: "person-add-outline",
  connection_accepted: "people-outline",
  destiny_ready: "star-outline",
};

function unreadTrayItem(item: Notification) {
  return !item.readAt && TRAY_TYPES.includes(item.type);
}

export function NotificationsScreen() {
  const router = useRouter();
  const userId = useSession().session?.user.id;
  const [items, setItems] = useState<Notification[]>(() =>
    userId
      ? (cachedInbox(userId)?.notifications.filter(unreadTrayItem) ?? [])
      : [],
  );

  const dismissed = useRef(new Set<string>());
  const latest = useRef(0);
  const refresh = useCallback(() => {
    const version = ++latest.current;
    listNotifications().then(all => {
      if (version === latest.current) {
        setItems(all.filter(n => unreadTrayItem(n) && !dismissed.current.has(n.id)));
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // The server folds several reactions/replies on the same thought into one
  // grouped row (extraCount, lastActorName) — reusing that grouping here
  // instead of re-deriving it client-side means a targeted refetch, not a
  // timer, each time a relevant event arrives while this screen is open.
  useEffect(() => {
    if (!userId) return;
    return onRealtimeEvent<NotificationCreatedEvent>(
      REALTIME_EVENTS.notificationCreated,
      (event) => {
        if (TRAY_TYPES.includes(event.type as Notification["type"])) refresh();
      },
    );
  }, [userId, refresh]);

  const onPress = (item: Notification) => {
    if (dismissed.current.has(item.id)) return;
    dismissed.current.add(item.id);
    setItems(prev => prev.filter(n => n.id !== item.id));
    void markNotificationsRead(item.groupIds).then(() => {
      if (userId) markNotificationRead(userId, item.groupIds);
    }).catch(() => {
      dismissed.current.delete(item.id);
      setItems(prev => prev.some(n => n.id === item.id) ? prev : [item, ...prev]);
      refresh();
    });

    if (item.type === "reaction" || item.type === "reply") {
      const thoughtId = item.payload.thoughtId;
      if (typeof thoughtId === "string") {
        router.push({
          pathname: "/thoughts/[thoughtId]",
          params: { thoughtId },
        });
      }
      return;
    }
    if (item.type === "connection_request") {
      router.push({
        pathname: "/(tabs)/connections",
        params: { segment: "Requests" },
      });
      return;
    }
    if (item.type === "connection_accepted") {
      const conversationId = item.payload.conversationId;
      if (typeof conversationId === "string") {
        router.push({
          pathname: "/(tabs)/connections/[conversationId]",
          params: { conversationId },
        });
      } else {
        router.push({
          pathname: "/(tabs)/connections",
          params: { segment: "Chats" },
        });
      }
      return;
    }
    if (item.type === "destiny_ready") {
      const encounterId = item.payload.encounterId;
      router.push({ pathname: "/(tabs)/destiny", params: typeof encounterId === "string" ? { encounterId } : {} });
    }
  };

  return (
    <ScreenContainer background="haze">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityLabel="Back">
          <Text style={styles.back}>‹ Back</Text>
        </Pressable>
        <Text style={styles.title}>Notifications</Text>
      </View>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>Nothing yet.</Text>}
        renderItem={({ item }) => (
          <Pressable onPress={() => onPress(item)}>
            <Card style={[styles.card, !item.readAt && styles.unread]}>
              <View style={styles.icon}>
                <Ionicons name={icons[item.type]} size={21} color="#30496D" />
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={styles.label}>{labelFor(item)}</Text>
                <Text style={styles.time}>
                  {new Date(item.createdAt).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                  })}
                </Text>
              </View>
              {!item.readAt && (
                <View accessibilityLabel="Unread" style={styles.dot} />
              )}
            </Card>
          </Pressable>
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.xs,
  },
  back: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: "#28466B",
  },
  title: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.xl,
    fontWeight: typography.weight.bold,
    color: colors.textPrimary,
  },
  list: {
    paddingHorizontal: spacing.lg,
    gap: spacing.sm,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#EFEDF5",
    alignItems: "center",
    justifyContent: "center",
  },
  time: { color: colors.textSecondary, fontSize: 12 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#355981" },
  card: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFCFA",
    marginBottom: spacing.sm,
  },
  unread: {
    borderColor: "#D6DEE9",
  },
  label: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
    color: colors.textPrimary,
  },
  empty: {
    fontFamily: typography.fontFamily,
    fontSize: typography.size.sm,
    color: colors.textSecondary,
    fontStyle: "italic",
  },
});
