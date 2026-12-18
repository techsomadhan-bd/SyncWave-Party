package com.techsomadhan.syncwave.model

import android.app.Application
import android.content.Context
import androidx.compose.runtime.*
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.techsomadhan.syncwave.network.PartyApiClient
import com.techsomadhan.syncwave.player.YouTubeUrlParser
import com.techsomadhan.syncwave.service.PartyForegroundService
import com.techsomadhan.syncwave.webrtc.WebRtcManager
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

class PartyViewModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("syncwave_prefs", Context.MODE_PRIVATE)
    val api = PartyApiClient()
    val rtc = WebRtcManager(app)

    val myPeerId: String = prefs.getString("peer_id", null) ?: UUID.randomUUID().toString().also {
        prefs.edit().putString("peer_id", it).apply()
    }

    var currentTab by mutableStateOf(MainTab.HOME)
    var partySubTab by mutableStateOf(PartySubTab.PLAYER)
    var isOnline by mutableStateOf(true)
    var isLoading by mutableStateOf(false)
    var statusMessage by mutableStateOf<String?>(null)

    var settings by mutableStateOf(
        AppSettings(
            displayName = prefs.getString("display_name", "Guest") ?: "Guest",
            language = prefs.getString("lang", "bn") ?: "bn",
            darkTheme = prefs.getBoolean("dark_theme", true),
            autoSync = prefs.getBoolean("auto_sync", true),
            notificationSound = prefs.getBoolean("notif_sound", true),
            joinMuted = prefs.getBoolean("join_muted", true),
            syncDelayMs = prefs.getInt("sync_delay", 0)
        )
    )

    var publicParties by mutableStateOf<List<PartyInfo>>(emptyList())
    var activeParty by mutableStateOf<PartyInfo?>(null)

    var currentVideoId by mutableStateOf("dQw4w9WgXcQ")
    var isPlaying by mutableStateOf(false)
    var currentSecond by mutableStateOf(0f)
    var seekSignal by mutableStateOf<Pair<Long, Float>?>(null)
    val queue = mutableStateListOf<QueueItem>()
    val chatMessages = mutableStateListOf<ChatMessage>()

    var isMicOn by mutableStateOf(false)
    var isCamOn by mutableStateOf(false)

    var showCreateModal by mutableStateOf(false)
    var showJoinModal by mutableStateOf(false)
    var showInviteModal by mutableStateOf(false)
    var showPartySettingsModal by mutableStateOf(false)

    private var heartbeatJob: Job? = null

    init {
        refreshHealthAndDirectory()
    }

    fun refreshHealthAndDirectory() {
        viewModelScope.launch {
            isOnline = api.checkHealth()
            publicParties = api.fetchPublicParties()
        }
    }

    fun saveUserSettings(newSettings: AppSettings) {
        settings = newSettings
        prefs.edit()
            .putString("display_name", newSettings.displayName)
            .putString("lang", newSettings.language)
            .putBoolean("dark_theme", newSettings.darkTheme)
            .putBoolean("auto_sync", newSettings.autoSync)
            .putBoolean("notif_sound", newSettings.notificationSound)
            .putBoolean("join_muted", newSettings.joinMuted)
            .putInt("sync_delay", newSettings.syncDelayMs)
            .apply()
        statusMessage = if (newSettings.language == "bn") "প্রোফাইল সেভ হয়েছে" else "Profile saved"
    }

    fun createParty(title: String, visibility: String, approval: Boolean, methods: InviteMethods) {
        viewModelScope.launch {
            isLoading = true
            val res = api.createParty(
                title = title.ifBlank { "${settings.displayName}'s Party" },
                hostName = settings.displayName,
                hostPeerId = myPeerId,
                visibility = visibility,
                approvalRequired = approval,
                methods = methods
            )
            isLoading = false
            res.onSuccess { party ->
                activeParty = party
                showCreateModal = false
                currentTab = MainTab.PARTY
                chatMessages.clear()
                chatMessages.add(ChatMessage(UUID.randomUUID().toString(), "System", "Party created (${party.partyCode})", isSystem = true))
                PartyForegroundService.start(getApplication(), party.title)
                startHeartbeat()
            }.onFailure {
                statusMessage = it.message ?: "Failed to create Party"
            }
        }
    }

    fun joinByCodeOrLink(rawInput: String, method: String = "code") {
        viewModelScope.launch {
            isLoading = true
            val extracted = if (rawInput.contains("code=")) {
                rawInput.substringAfter("code=").substringBefore("&").trim().uppercase()
            } else {
                rawInput.trim().uppercase()
            }
            val lookup = api.lookupCode(extracted)
            lookup.onSuccess { partyId ->
                joinById(partyId, method)
            }.onFailure {
                isLoading = false
                statusMessage = it.message ?: "Invalid Party Code"
            }
        }
    }

    fun joinById(partyId: String, method: String = "code") {
        viewModelScope.launch {
            isLoading = true
            val res = api.joinParty(partyId, myPeerId, settings.displayName, method)
            isLoading = false
            res.onSuccess { (status, party) ->
                if (status == "pending") {
                    statusMessage = "Waiting for Host approval..."
                } else if (party != null) {
                    activeParty = party
                    showJoinModal = false
                    currentTab = MainTab.PARTY
                    chatMessages.clear()
                    chatMessages.add(ChatMessage(UUID.randomUUID().toString(), "System", "Joined ${party.title}", isSystem = true))
                    PartyForegroundService.start(getApplication(), party.title)
                    startHeartbeat()
                }
            }.onFailure {
                statusMessage = it.message ?: "Unable to join Party"
            }
        }
    }

    fun updateActivePartySettings(visibility: String, locked: Boolean, approval: Boolean, methods: InviteMethods) {
        val p = activeParty ?: return
        if (p.ownerToken.isBlank()) return
        viewModelScope.launch {
            val res = api.updateSettings(p.partyId, p.ownerToken, visibility, locked, approval, methods)
            res.onSuccess { updated ->
                activeParty = updated.copy(ownerToken = p.ownerToken)
                showPartySettingsModal = false
                statusMessage = "Party settings updated"
            }.onFailure {
                statusMessage = it.message ?: "Update failed"
            }
        }
    }

    fun loadYoutubeUrl(urlOrId: String, addToQueue: Boolean = false) {
        val id = YouTubeUrlParser.extractId(urlOrId)
        if (id == null) {
            statusMessage = "Invalid YouTube link"
            return
        }
        if (addToQueue) {
            queue.add(QueueItem(UUID.randomUUID().toString(), id, "YouTube Video ($id)", settings.displayName))
            statusMessage = "Added to Queue"
        } else {
            currentVideoId = id
            isPlaying = true
        }
    }

    fun playNextInQueue() {
        if (queue.isNotEmpty()) {
            val next = queue.removeAt(0)
            currentVideoId = next.videoId
            isPlaying = true
        }
    }

    fun toggleMic() {
        isMicOn = rtc.toggleMicrophone(!isMicOn)
    }

    fun toggleCam() {
        isCamOn = rtc.toggleCamera(!isCamOn)
    }

    fun sendChat(text: String) {
        if (text.isBlank()) return
        chatMessages.add(ChatMessage(UUID.randomUUID().toString(), settings.displayName, text.trim()))
    }

    fun leaveParty() {
        val p = activeParty ?: return
        heartbeatJob?.cancel()
        rtc.release()
        isMicOn = false
        isCamOn = false
        PartyForegroundService.stop(getApplication())
        viewModelScope.launch {
            api.leaveParty(p.partyId, myPeerId)
            activeParty = null
            currentTab = MainTab.HOME
            refreshHealthAndDirectory()
        }
    }

    private fun startHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = viewModelScope.launch {
            while (activeParty != null) {
                delay(15000)
                val p = activeParty ?: break
                val updated = api.sendPresence(p.partyId, myPeerId)
                if (updated != null) {
                    activeParty = updated.copy(ownerToken = p.ownerToken)
                }
            }
        }
    }

    override fun onCleared() {
        rtc.release()
        super.onCleared()
    }
}
