package com.imvj.cardledger

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.fragment.app.FragmentActivity
import com.imvj.cardledger.ui.nav.AppNav
import com.imvj.cardledger.ui.theme.CardLedgerTheme

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (!BuildConfig.DEBUG) {
            window.setFlags(
                WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE,
            )
        }

        // Request highest available refresh rate for smoothest animations
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            window.let { win ->
                val display = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    display
                } else {
                    @Suppress("DEPRECATION")
                    win.windowManager.defaultDisplay
                }
                val modes = display?.supportedModes
                modes?.maxByOrNull { it.refreshRate }?.let { maxMode ->
                    val layoutParams = win.attributes
                    layoutParams.preferredDisplayModeId = maxMode.modeId
                    win.attributes = layoutParams
                }
            }
        }

        setContent { CardLedgerTheme { AppNav() } }
    }
}
