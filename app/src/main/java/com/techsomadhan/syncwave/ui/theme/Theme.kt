package com.techsomadhan.syncwave.ui.theme

import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val DeepNavy = Color(0xFF070B14)
val CardDark = Color(0xCC11192B)
val BorderDark = Color(0x3338BDF8)
val ElectricBlue = Color(0xFF38BDF8)
val NeonPurple = Color(0xFFA855F7)
val MintGreen = Color(0xFF10B981)
val CoralRed = Color(0xFFEF4444)

private val DarkColors = darkColorScheme(
    primary = ElectricBlue,
    secondary = NeonPurple,
    tertiary = MintGreen,
    background = DeepNavy,
    surface = Color(0xFF101726),
    surfaceVariant = Color(0xFF192338),
    onPrimary = Color(0xFF04070D),
    onSecondary = Color.White,
    onBackground = Color(0xFFE2E8F0),
    onSurface = Color(0xFFE2E8F0),
    outline = Color(0xFF334155)
)

private val LightColors = lightColorScheme(
    primary = Color(0xFF0284C7),
    secondary = Color(0xFF7E22CE),
    tertiary = Color(0xFF059669),
    background = Color(0xFFF1F5F9),
    surface = Color.White,
    surfaceVariant = Color(0xFFE2E8F0),
    onPrimary = Color.White,
    onSecondary = Color.White,
    onBackground = Color(0xFF0F172A),
    onSurface = Color(0xFF0F172A),
    outline = Color(0xFFCBD5E1)
)

@Composable
fun SyncWaveTheme(darkTheme: Boolean = true, content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        typography = Typography(),
        content = content
    )
}
