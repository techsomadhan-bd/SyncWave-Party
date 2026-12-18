package com.techsomadhan.syncwave.ui.components

import android.graphics.Bitmap
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import com.techsomadhan.syncwave.ui.theme.*

@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.88f),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.25f)),
        shadowElevation = 6.dp
    ) {
        Column(modifier = Modifier.padding(16.dp), content = content)
    }
}

@Composable
fun GradientButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true
) {
    val brush = Brush.horizontalGradient(listOf(ElectricBlue, NeonPurple))
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.fillMaxWidth().height(50.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = Color.Transparent),
        contentPadding = PaddingValues()
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(if (enabled) brush else SolidColor(Color.Gray)),
            contentAlignment = Alignment.Center
        ) {
            Text(text = text, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }
    }
}

@Composable
fun StatusPill(isOnline: Boolean, label: String) {
    val dotColor = if (isOnline) MintGreen else CoralRed
    Row(
        modifier = Modifier
            .clip(CircleShape)
            .background(dotColor.copy(alpha = 0.16f))
            .border(1.dp, dotColor.copy(alpha = 0.5f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(dotColor))
        Text(text = label, color = dotColor, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
fun QrCodeImage(content: String, sizeDp: Int = 180) {
    val bitmap = remember(content) {
        try {
            val size = 512
            val bits = QRCodeWriter().encode(content.ifBlank { "SyncWave" }, BarcodeFormat.QR_CODE, size, size)
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.RGB_565)
            for (x in 0 until size) {
                for (y in 0 until size) {
                    bmp.setPixel(x, y, if (bits[x, y]) android.graphics.Color.BLACK else android.graphics.Color.WHITE)
                }
            }
            bmp.asImageBitmap()
        } catch (e: Exception) {
            null
        }
    }
    if (bitmap != null) {
        Box(
            modifier = Modifier
                .size(sizeDp.dp)
                .clip(RoundedCornerShape(14.dp))
                .background(Color.White)
                .padding(10.dp),
            contentAlignment = Alignment.Center
        ) {
            Image(bitmap = bitmap, contentDescription = "Party QR Code", modifier = Modifier.fillMaxSize())
        }
    }
}

object Strings {
    fun get(lang: String, key: String): String {
        val bn = lang == "bn"
        return when (key) {
            "home" -> if (bn) "হোম" else "Home"
            "discover" -> if (bn) "ডিসকভার" else "Discover"
            "party" -> if (bn) "পার্টি" else "Active Party"
            "profile" -> if (bn) "প্রোফাইল" else "Profile"
            "create_party" -> if (bn) "নতুন পার্টি তৈরি করুন" else "Create Party"
            "join_party" -> if (bn) "পার্টিতে যোগ দিন" else "Join Party"
            "invite" -> if (bn) "বন্ধুদের আমন্ত্রণ জানান" else "Invite Friends"
            "settings" -> if (bn) "পার্টি সেটিংস" else "Party Settings"
            "leave" -> if (bn) "লিভ" else "Leave"
            "online" -> if (bn) "অনলাইন" else "Online"
            "offline" -> if (bn) "অফলাইন" else "Offline"
            else -> key
        }
    }
}
