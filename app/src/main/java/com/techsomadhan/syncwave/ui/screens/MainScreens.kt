package com.techsomadhan.syncwave.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.techsomadhan.syncwave.model.*
import com.techsomadhan.syncwave.player.YouTubeSyncPlayerView
import com.techsomadhan.syncwave.ui.components.*
import com.techsomadhan.syncwave.ui.theme.*

@Composable
fun HomeScreen(vm: PartyViewModel) {
    val lang = vm.settings.language
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        GlassCard {
            Text("WATCH · LISTEN · TOGETHER", color = ElectricBlue, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.height(6.dp))
            Text(
                text = if (lang == "bn") "বন্ধুদের সাথে একসাথে গান ও ভিডিও উপভোগ করুন" else "Stream YouTube & Voice Chat in Real-Time Sync",
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(14.dp))
            GradientButton(text = Strings.get(lang, "create_party"), onClick = { vm.showCreateModal = true })
            Spacer(Modifier.height(10.dp))
            OutlinedButton(
                onClick = { vm.showJoinModal = true },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(14.dp)
            ) {
                Text(Strings.get(lang, "join_party"), fontWeight = FontWeight.Bold)
            }
        }

        if (vm.activeParty != null) {
            GlassCard {
                Text("Active Party Running", color = MintGreen, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                Text(vm.activeParty!!.title, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                GradientButton(text = "Return to Party", onClick = { vm.currentTab = MainTab.PARTY })
            }
        }
    }
}

@Composable
fun DiscoverScreen(vm: PartyViewModel) {
    var search by remember { mutableStateOf("") }
    val filtered = vm.publicParties.filter {
        it.title.contains(search, ignoreCase = true) || it.hostName.contains(search, ignoreCase = true)
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            Text("Public Parties", fontSize = 20.sp, fontWeight = FontWeight.Bold)
            IconButton(onClick = { vm.refreshHealthAndDirectory() }) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh")
            }
        }
        OutlinedTextField(
            value = search,
            onValueChange = { search = it },
            placeholder = { Text("Search parties or host...") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(12.dp)
        )
        if (filtered.isEmpty()) {
            GlassCard {
                Text("No active public parties right now. Create one from Home!", color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.7f))
            }
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                items(filtered) { p ->
                    GlassCard {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(p.title, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                                Text("Host: ${p.hostName} · ${p.memberCount} online", fontSize = 12.sp, color = ElectricBlue)
                            }
                            Button(onClick = { vm.joinById(p.partyId, "code") }, shape = RoundedCornerShape(10.dp)) {
                                Text("Join")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ActivePartyScreen(vm: PartyViewModel) {
    val party = vm.activeParty
    if (party == null) {
        Box(modifier = Modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            GlassCard {
                Text("No Active Party", fontSize = 18.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                Text("Create a new party or join with a code to start watching together.")
                Spacer(Modifier.height(14.dp))
                GradientButton(text = "Create Party", onClick = { vm.showCreateModal = true })
            }
        }
        return
    }

    Column(modifier = Modifier.fillMaxSize().padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        GlassCard {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(party.title, fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text("Code: ${party.partyCode} · ${party.members.size.coerceAtLeast(1)} members", fontSize = 12.sp, color = ElectricBlue)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    IconButton(onClick = { vm.showInviteModal = true }) { Icon(Icons.Default.Share, "Invite", tint = ElectricBlue) }
                    if (party.ownerToken.isNotBlank()) {
                        IconButton(onClick = { vm.showPartySettingsModal = true }) { Icon(Icons.Default.Settings, "Settings") }
                    }
                    IconButton(onClick = { vm.leaveParty() }) { Icon(Icons.Default.ExitToApp, "Leave", tint = CoralRed) }
                }
            }
        }

        val tabs = listOf(PartySubTab.PLAYER to "Player", PartySubTab.MEDIA to "Live", PartySubTab.CHAT to "Chat", PartySubTab.MEMBERS to "Members")
        TabRow(selectedTabIndex = tabs.indexOfFirst { it.first == vm.partySubTab }) {
            tabs.forEach { (tab, label) ->
                Tab(selected = vm.partySubTab == tab, onClick = { vm.partySubTab = tab }, text = { Text(label, fontSize = 12.sp) })
            }
        }

        when (vm.partySubTab) {
            PartySubTab.PLAYER -> PlayerSubTabView(vm)
            PartySubTab.MEDIA -> LiveMediaSubTabView(vm)
            PartySubTab.CHAT -> ChatSubTabView(vm)
            PartySubTab.MEMBERS -> MembersSubTabView(vm, party)
        }
    }
}

@Composable
private fun PlayerSubTabView(vm: PartyViewModel) {
    var urlInput by remember { mutableStateOf("") }
    Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        YouTubeSyncPlayerView(
            videoId = vm.currentVideoId,
            isPlaying = vm.isPlaying,
            seekSignal = vm.seekSignal,
            onProgress = { vm.currentSecond = it },
            onStateChanged = { vm.isPlaying = it }
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            Button(onClick = { vm.isPlaying = !vm.isPlaying }, modifier = Modifier.weight(1f)) {
                Text(if (vm.isPlaying) "Pause" else "Play")
            }
            OutlinedButton(onClick = { vm.playNextInQueue() }, modifier = Modifier.weight(1f)) {
                Text("Next (${vm.queue.size})")
            }
        }
        OutlinedTextField(
            value = urlInput,
            onValueChange = { urlInput = it },
            label = { Text("Paste YouTube Link or Video ID") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { vm.loadYoutubeUrl(urlInput, false); urlInput = "" }, modifier = Modifier.weight(1f)) {
                Text("Play Now")
            }
            OutlinedButton(onClick = { vm.loadYoutubeUrl(urlInput, true); urlInput = "" }, modifier = Modifier.weight(1f)) {
                Text("+ Queue")
            }
        }
    }
}

@Composable
private fun LiveMediaSubTabView(vm: PartyViewModel) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        GlassCard {
            Text("Voice & Video Controls", fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = { vm.toggleMic() },
                    colors = ButtonDefaults.buttonColors(containerColor = if (vm.isMicOn) MintGreen else MaterialTheme.colorScheme.surfaceVariant),
                    modifier = Modifier.weight(1f)
                ) {
                    Text(if (vm.isMicOn) "Mic: ON" else "Mic: OFF")
                }
                Button(
                    onClick = { vm.toggleCam() },
                    colors = ButtonDefaults.buttonColors(containerColor = if (vm.isCamOn) ElectricBlue else MaterialTheme.colorScheme.surfaceVariant),
                    modifier = Modifier.weight(1f)
                ) {
                    Text(if (vm.isCamOn) "Cam: ON" else "Cam: OFF")
                }
            }
        }
    }
}

@Composable
private fun ChatSubTabView(vm: PartyViewModel) {
    var msg by remember { mutableStateOf("") }
    Column(modifier = Modifier.fillMaxSize()) {
        LazyColumn(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(vm.chatMessages) { m ->
                GlassCard {
                    Text(m.senderName, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = if (m.isSystem) MintGreen else ElectricBlue)
                    Text(m.text, fontSize = 14.sp)
                }
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = msg, onValueChange = { msg = it }, placeholder = { Text("Message...") }, modifier = Modifier.weight(1f), singleLine = true)
            Button(onClick = { vm.sendChat(msg); msg = "" }) { Text("Send") }
        }
    }
}

@Composable
private fun MembersSubTabView(vm: PartyViewModel, party: PartyInfo) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items(party.members) { m ->
            GlassCard {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Text(m.name, fontWeight = FontWeight.Bold)
                    Text(m.role.name, color = NeonPurple, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
fun ProfileScreen(vm: PartyViewModel) {
    var name by remember { mutableStateOf(vm.settings.displayName) }
    var darkTheme by remember { mutableStateOf(vm.settings.darkTheme) }
    var lang by remember { mutableStateOf(vm.settings.language) }
    var autoSync by remember { mutableStateOf(vm.settings.autoSync) }
    var notif by remember { mutableStateOf(vm.settings.notificationSound) }
    var joinMuted by remember { mutableStateOf(vm.settings.joinMuted) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        GlassCard {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Box(
                    modifier = Modifier.size(56.dp).clip(CircleShape).background(Brush.linearGradient(listOf(ElectricBlue, NeonPurple))),
                    contentAlignment = Alignment.Center
                ) {
                    Text(name.take(1).uppercase().ifBlank { "G" }, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                }
                Column {
                    Text(name.ifBlank { "Guest" }, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text("Peer ID: ${vm.myPeerId.take(8)}", fontSize = 12.sp, color = ElectricBlue)
                }
            }
        }

        GlassCard {
            Text("Your Details", fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = name,
                onValueChange = { name = it },
                label = { Text("Display Name") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = lang == "bn", onClick = { lang = "bn" }, label = { Text("বাংলা") })
                FilterChip(selected = lang == "en", onClick = { lang = "en" }, label = { Text("English") })
            }
        }

        GlassCard {
            Text("Preferences", fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Spacer(Modifier.height(8.dp))
            PrefSwitch("Dark Liquid-Glass Theme", darkTheme) { darkTheme = it }
            PrefSwitch("Auto-Sync Correction", autoSync) { autoSync = it }
            PrefSwitch("Notification Sounds", notif) { notif = it }
            PrefSwitch("Join with Mic Muted", joinMuted) { joinMuted = it }
            Spacer(Modifier.height(12.dp))
            GradientButton(
                text = "Save Profile & Preferences",
                onClick = {
                    vm.saveUserSettings(
                        vm.settings.copy(
                            displayName = name.ifBlank { "Guest" },
                            language = lang,
                            darkTheme = darkTheme,
                            autoSync = autoSync,
                            notificationSound = notif,
                            joinMuted = joinMuted
                        )
                    )
                }
            )
        }
    }
}

@Composable
private fun PrefSwitch(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, fontSize = 14.sp)
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
