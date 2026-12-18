package com.techsomadhan.syncwave.ui.modals

import android.content.Intent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.techsomadhan.syncwave.model.InviteMethods
import com.techsomadhan.syncwave.model.PartyViewModel
import com.techsomadhan.syncwave.ui.components.GradientButton
import com.techsomadhan.syncwave.ui.components.QrCodeImage

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PartyModalsHost(vm: PartyViewModel) {
    if (vm.showCreateModal) {
        ModalBottomSheet(onDismissRequest = { vm.showCreateModal = false }) {
            CreatePartySheet(vm)
        }
    }
    if (vm.showJoinModal) {
        ModalBottomSheet(onDismissRequest = { vm.showJoinModal = false }) {
            JoinPartySheet(vm)
        }
    }
    if (vm.showInviteModal && vm.activeParty != null) {
        ModalBottomSheet(onDismissRequest = { vm.showInviteModal = false }) {
            InviteFriendsSheet(vm)
        }
    }
    if (vm.showPartySettingsModal && vm.activeParty != null) {
        ModalBottomSheet(onDismissRequest = { vm.showPartySettingsModal = false }) {
            PartySettingsSheet(vm)
        }
    }
}

@Composable
private fun CreatePartySheet(vm: PartyViewModel) {
    var title by remember { mutableStateOf("") }
    var isPrivate by remember { mutableStateOf(false) }
    var approval by remember { mutableStateOf(false) }
    var allowCode by remember { mutableStateOf(true) }
    var allowLink by remember { mutableStateOf(true) }
    var allowQr by remember { mutableStateOf(true) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 32.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Create New Party", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = title,
            onValueChange = { title = it },
            label = { Text("Party Name") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        SwitchRow("Private Party (Hide from Discover)", isPrivate) { isPrivate = it }
        SwitchRow("Require Host Approval", approval) { approval = it }
        HorizontalDivider()
        Text("Allowed Invite Methods", fontWeight = FontWeight.SemiBold)
        SwitchRow("Join by Party Code", allowCode) { allowCode = it }
        SwitchRow("Join by Invite Link", allowLink) { allowLink = it }
        SwitchRow("Join by QR Code", allowQr) { allowQr = it }

        GradientButton(
            text = if (vm.isLoading) "Creating..." else "Launch Party",
            enabled = !vm.isLoading,
            onClick = {
                vm.createParty(
                    title = title,
                    visibility = if (isPrivate) "private" else "public",
                    approval = approval,
                    methods = InviteMethods(allowCode, allowLink, allowQr)
                )
            }
        )
    }
}

@Composable
private fun JoinPartySheet(vm: PartyViewModel) {
    var input by remember { mutableStateOf("") }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Text("Join a Party", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        OutlinedTextField(
            value = input,
            onValueChange = { input = it },
            label = { Text("Enter 6-Digit Code or Invite Link") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth()
        )
        GradientButton(
            text = if (vm.isLoading) "Connecting..." else "Join Now",
            enabled = input.isNotBlank() && !vm.isLoading,
            onClick = {
                val method = if (input.contains("http")) "link" else "code"
                vm.joinByCodeOrLink(input, method)
            }
        )
    }
}

@Composable
private fun InviteFriendsSheet(vm: PartyViewModel) {
    val party = vm.activeParty ?: return
    val clipboard = LocalClipboardManager.current
    val context = LocalContext.current
    val inviteLink = "https://techsomadhan-bd.github.io/SyncWave-Party/?code=${party.partyCode}"

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 32.dp)
            .verticalScroll(rememberScrollState()),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("Invite Friends", fontSize = 20.sp, fontWeight = FontWeight.Bold, modifier = Modifier.fillMaxWidth())

        if (party.inviteMethods.qr) {
            QrCodeImage(content = inviteLink, sizeDp = 170)
        }

        if (party.inviteMethods.code) {
            OutlinedTextField(
                value = party.partyCode,
                onValueChange = {},
                readOnly = true,
                label = { Text("Party Code") },
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedButton(
                onClick = {
                    clipboard.setText(AnnotatedString(party.partyCode))
                    vm.statusMessage = "Party Code copied!"
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text("Copy Party Code")
            }
        }

        if (party.inviteMethods.link) {
            OutlinedTextField(
                value = inviteLink,
                onValueChange = {},
                readOnly = true,
                label = { Text("Invite Link") },
                modifier = Modifier.fillMaxWidth()
            )
            OutlinedButton(
                onClick = {
                    clipboard.setText(AnnotatedString(inviteLink))
                    vm.statusMessage = "Invite Link copied!"
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp)
            ) {
                Text("Copy Invite Link")
            }
        }

        GradientButton(
            text = "Share via...",
            onClick = {
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_TEXT, "Join my SyncWave Party (${party.title})! Code: ${party.partyCode} | Link: $inviteLink")
                }
                context.startActivity(Intent.createChooser(sendIntent, "Share Party"))
            }
        )
    }
}

@Composable
private fun PartySettingsSheet(vm: PartyViewModel) {
    val party = vm.activeParty ?: return
    var isPrivate by remember { mutableStateOf(party.visibility == "private") }
    var locked by remember { mutableStateOf(party.locked) }
    var approval by remember { mutableStateOf(party.approvalRequired) }
    var allowCode by remember { mutableStateOf(party.inviteMethods.code) }
    var allowLink by remember { mutableStateOf(party.inviteMethods.link) }
    var allowQr by remember { mutableStateOf(party.inviteMethods.qr) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 32.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text("Party Settings (Host)", fontSize = 20.sp, fontWeight = FontWeight.Bold)
        SwitchRow("Private Party", isPrivate) { isPrivate = it }
        SwitchRow("Lock Party (Block all joins)", locked) { locked = it }
        SwitchRow("Join Approval Required", approval) { approval = it }
        HorizontalDivider()
        SwitchRow("Enable Code Join", allowCode) { allowCode = it }
        SwitchRow("Enable Link Join", allowLink) { allowLink = it }
        SwitchRow("Enable QR Join", allowQr) { allowQr = it }

        GradientButton(
            text = "Save Party Settings",
            onClick = {
                vm.updateActivePartySettings(
                    visibility = if (isPrivate) "private" else "public",
                    locked = locked,
                    approval = approval,
                    methods = InviteMethods(allowCode, allowLink, allowQr)
                )
            }
        )
    }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, fontSize = 14.sp)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
