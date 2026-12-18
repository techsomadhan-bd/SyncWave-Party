package com.techsomadhan.syncwave.player

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.pierfrancescosoffritti.androidyoutubeplayer.core.player.PlayerConstants
import com.pierfrancescosoffritti.androidyoutubeplayer.core.player.YouTubePlayer
import com.pierfrancescosoffritti.androidyoutubeplayer.core.player.listeners.AbstractYouTubePlayerListener
import com.pierfrancescosoffritti.androidyoutubeplayer.core.player.views.YouTubePlayerView

object YouTubeUrlParser {
    private val regex = Regex("""(?:v=|youtu\.be/|shorts/|embed/)([a-zA-Z0-9_-]{11})""")
    fun extractId(input: String): String? {
        val trimmed = input.trim()
        if (trimmed.matches(Regex("""^[a-zA-Z0-9_-]{11}$"""))) return trimmed
        return regex.find(trimmed)?.groupValues?.getOrNull(1)
    }
}

@Composable
fun YouTubeSyncPlayerView(
    videoId: String,
    isPlaying: Boolean,
    seekSignal: Pair<Long, Float>?,
    onProgress: (Float) -> Unit,
    onStateChanged: (Boolean) -> Unit
) {
    val lifecycleOwner = LocalLifecycleOwner.current
    var playerRef by remember { mutableStateOf<YouTubePlayer?>(null) }
    var lastLoadedId by remember { mutableStateOf("") }

    LaunchedEffect(videoId, playerRef) {
        val p = playerRef ?: return@LaunchedEffect
        if (videoId.isNotBlank() && videoId != lastLoadedId) {
            lastLoadedId = videoId
            if (isPlaying) p.loadVideo(videoId, 0f) else p.cueVideo(videoId, 0f)
        }
    }

    LaunchedEffect(isPlaying, playerRef) {
        val p = playerRef ?: return@LaunchedEffect
        if (videoId.isNotBlank()) {
            if (isPlaying) p.play() else p.pause()
        }
    }

    LaunchedEffect(seekSignal, playerRef) {
        val p = playerRef ?: return@LaunchedEffect
        val targetSec = seekSignal?.second ?: return@LaunchedEffect
        p.seekTo(targetSec)
    }

    AndroidView(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(16.dp)),
        factory = { ctx ->
            YouTubePlayerView(ctx).apply {
                lifecycleOwner.lifecycle.addObserver(this)
                addYouTubePlayerListener(object : AbstractYouTubePlayerListener() {
                    override fun onReady(youTubePlayer: YouTubePlayer) {
                        playerRef = youTubePlayer
                        if (videoId.isNotBlank()) {
                            lastLoadedId = videoId
                            if (isPlaying) youTubePlayer.loadVideo(videoId, 0f)
                            else youTubePlayer.cueVideo(videoId, 0f)
                        }
                    }

                    override fun onCurrentSecond(youTubePlayer: YouTubePlayer, second: Float) {
                        onProgress(second)
                    }

                    override fun onStateChange(youTubePlayer: YouTubePlayer, state: PlayerConstants.PlayerState) {
                        when (state) {
                            PlayerConstants.PlayerState.PLAYING -> onStateChanged(true)
                            PlayerConstants.PlayerState.PAUSED -> onStateChanged(false)
                            else -> {}
                        }
                    }
                })
            }
        }
    )
}
