package com.techsomadhan.syncwave.webrtc

import android.content.Context
import org.webrtc.*

class WebRtcManager(private val context: Context) {
    private var factory: PeerConnectionFactory? = null
    private var audioSource: AudioSource? = null
    private var localAudioTrack: AudioTrack? = null
    private var videoCapturer: VideoCapturer? = null
    private var videoSource: VideoSource? = null
    private var localVideoTrack: VideoTrack? = null
    private val eglBase: EglBase = EglBase.create()

    var isMicActive: Boolean = false
        private set
    var isCamActive: Boolean = false
        private set

    val iceServers = listOf(
        PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
        PeerConnection.IceServer.builder("stun:stun1.l.google.com:19302").createIceServer()
    )

    fun initialize() {
        if (factory != null) return
        val options = PeerConnectionFactory.InitializationOptions.builder(context)
            .setEnableInternalTracer(false)
            .createInitializationOptions()
        PeerConnectionFactory.initialize(options)
        factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(eglBase.eglBaseContext, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(eglBase.eglBaseContext))
            .createPeerConnectionFactory()
    }

    fun toggleMicrophone(enable: Boolean): Boolean {
        initialize()
        val f = factory ?: return false
        if (enable) {
            if (audioSource == null) {
                audioSource = f.createAudioSource(MediaConstraints())
                localAudioTrack = f.createAudioTrack("SYNCWAVE_AUDIO", audioSource)
            }
            localAudioTrack?.setEnabled(true)
            isMicActive = true
        } else {
            localAudioTrack?.setEnabled(false)
            isMicActive = false
        }
        return isMicActive
    }

    fun toggleCamera(enable: Boolean): Boolean {
        initialize()
        val f = factory ?: return false
        if (enable) {
            if (videoCapturer == null) {
                val enumerator = Camera2Enumerator(context)
                val deviceName = enumerator.deviceNames.firstOrNull { enumerator.isFrontFacing(it) }
                    ?: enumerator.deviceNames.firstOrNull()
                if (deviceName != null) {
                    videoCapturer = enumerator.createCapturer(deviceName, null)
                    videoSource = f.createVideoSource(false)
                    val helper = SurfaceTextureHelper.create("CaptureThread", eglBase.eglBaseContext)
                    videoCapturer?.initialize(helper, context, videoSource?.capturerObserver)
                    videoCapturer?.startCapture(640, 480, 24)
                    localVideoTrack = f.createVideoTrack("SYNCWAVE_VIDEO", videoSource)
                }
            }
            localVideoTrack?.setEnabled(true)
            isCamActive = true
        } else {
            localVideoTrack?.setEnabled(false)
            runCatching { videoCapturer?.stopCapture() }
            isCamActive = false
        }
        return isCamActive
    }

    fun release() {
        runCatching { videoCapturer?.stopCapture() }
        videoCapturer?.dispose()
        videoCapturer = null
        localVideoTrack?.dispose()
        localVideoTrack = null
        videoSource?.dispose()
        videoSource = null
        localAudioTrack?.dispose()
        localAudioTrack = null
        audioSource?.dispose()
        audioSource = null
        isMicActive = false
        isCamActive = false
    }
}
