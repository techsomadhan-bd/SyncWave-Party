package com.techsomadhan.syncwave.model

enum class MainTab { HOME, DISCOVER, PARTY, PROFILE }
enum class PartySubTab { PLAYER, MEDIA, CHAT, MEMBERS }
enum class MemberRole { OWNER, ADMIN, MEMBER }

data class InviteMethods(
    val code: Boolean = true,
    val link: Boolean = true,
    val qr: Boolean = true
)

data class MemberPermissions(
    val canPlay: Boolean = true,
    val canSeek: Boolean = false,
    val canQueue: Boolean = true,
    val canShareFiles: Boolean = true
)

data class MemberInfo(
    val peerId: String,
    val name: String,
    val role: MemberRole = MemberRole.MEMBER,
    val isMuted: Boolean = false,
    val isCameraOn: Boolean = false,
    val permissions: MemberPermissions = MemberPermissions()
)

data class PartyInfo(
    val partyId: String,
    val partyCode: String,
    val ownerToken: String = "",
    val title: String,
    val hostName: String,
    val hostPeerId: String = "",
    val visibility: String = "public",
    val locked: Boolean = false,
    val approvalRequired: Boolean = false,
    val inviteMethods: InviteMethods = InviteMethods(),
    val memberCount: Int = 1,
    val members: List<MemberInfo> = emptyList(),
    val pendingMembers: List<MemberInfo> = emptyList()
)

data class QueueItem(
    val id: String,
    val videoId: String,
    val title: String,
    val addedBy: String
)

data class ChatMessage(
    val id: String,
    val senderName: String,
    val text: String,
    val timestamp: Long = System.currentTimeMillis(),
    val isSystem: Boolean = false
)

data class AppSettings(
    val displayName: String = "Guest",
    val language: String = "bn",
    val darkTheme: Boolean = true,
    val autoSync: Boolean = true,
    val notificationSound: Boolean = true,
    val joinMuted: Boolean = true,
    val syncDelayMs: Int = 0
)
