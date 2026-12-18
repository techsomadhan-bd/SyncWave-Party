package com.techsomadhan.syncwave

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.techsomadhan.syncwave.model.MainTab
import com.techsomadhan.syncwave.model.PartyViewModel
import com.techsomadhan.syncwave.ui.components.StatusPill
import com.techsomadhan.syncwave.ui.components.Strings
import com.techsomadhan.syncwave.ui.modals.PartyModalsHost
import com.techsomadhan.syncwave.ui.screens.*
import com.techsomadhan.syncwave.ui.theme.ElectricBlue
import com.techsomadhan.syncwave.ui.theme.SyncWaveTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val deepCode = intent?.data?.getQueryParameter("code")
        setContent {
            val vm: PartyViewModel = viewModel()
            val snackbarHostState = remember { SnackbarHostState() }

            val permLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestMultiplePermissions()
            ) {}

            LaunchedEffect(Unit) {
                val perms = mutableListOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA)
                if (Build.VERSION.SDK_INT >= 33) perms.add(Manifest.permission.POST_NOTIFICATIONS)
                permLauncher.launch(perms.toTypedArray())
                if (!deepCode.isNullOrBlank()) {
                    vm.joinByCodeOrLink(deepCode, "link")
                }
            }

            LaunchedEffect(vm.statusMessage) {
                val msg = vm.statusMessage ?: return@LaunchedEffect
                snackbarHostState.showSnackbar(msg)
                vm.statusMessage = null
            }

            SyncWaveTheme(darkTheme = vm.settings.darkTheme) {
                Scaffold(
                    snackbarHost = { SnackbarHost(snackbarHostState) },
                    topBar = {
                        Surface(color = MaterialTheme.colorScheme.surface) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .statusBarsPadding()
                                    .padding(horizontal = 16.dp, vertical = 12.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column {
                                    Text("SyncWave", fontWeight = FontWeight.ExtraBold, fontSize = 19.sp)
                                    Text("by TechSomadhan", fontSize = 11.sp, color = ElectricBlue)
                                }
                                StatusPill(
                                    isOnline = vm.isOnline,
                                    label = Strings.get(vm.settings.language, if (vm.isOnline) "online" else "offline")
                                )
                            }
                        }
                    },
                    bottomBar = {
                        NavigationBar {
                            val lang = vm.settings.language
                            NavigationBarItem(
                                selected = vm.currentTab == MainTab.HOME,
                                onClick = { vm.currentTab = MainTab.HOME },
                                icon = { Icon(Icons.Default.Home, null) },
                                label = { Text(Strings.get(lang, "home")) }
                            )
                            NavigationBarItem(
                                selected = vm.currentTab == MainTab.DISCOVER,
                                onClick = { vm.currentTab = MainTab.DISCOVER },
                                icon = { Icon(Icons.Default.Explore, null) },
                                label = { Text(Strings.get(lang, "discover")) }
                            )
                            NavigationBarItem(
                                selected = vm.currentTab == MainTab.PARTY,
                                onClick = { vm.currentTab = MainTab.PARTY },
                                icon = { Icon(Icons.Default.MusicNote, null) },
                                label = { Text(Strings.get(lang, "party")) }
                            )
                            NavigationBarItem(
                                selected = vm.currentTab == MainTab.PROFILE,
                                onClick = { vm.currentTab = MainTab.PROFILE },
                                icon = { Icon(Icons.Default.Person, null) },
                                label = { Text(Strings.get(lang, "profile")) }
                            )
                        }
                    }
                ) { inner ->
                    Box(modifier = Modifier.padding(inner).fillMaxSize()) {
                        when (vm.currentTab) {
                            MainTab.HOME -> HomeScreen(vm)
                            MainTab.DISCOVER -> DiscoverScreen(vm)
                            MainTab.PARTY -> ActivePartyScreen(vm)
                            MainTab.PROFILE -> ProfileScreen(vm)
                        }
                    }
                    PartyModalsHost(vm)
                }
            }
        }
    }
}
