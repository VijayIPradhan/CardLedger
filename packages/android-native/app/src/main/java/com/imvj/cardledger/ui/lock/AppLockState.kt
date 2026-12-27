package com.imvj.cardledger.ui.lock

import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow

object AppLock {
    // Starts locked; the gate only appears for users who have authenticated at least once
    // because AppNav only renders the LockScreen if token == true.
    val locked = MutableStateFlow(true)
    private var backgroundedAt: Long = 0L
    private const val LOCK_AFTER_MS = 5 * 60 * 1000L

    fun onBackground() { backgroundedAt = SystemClock.elapsedRealtime() }
    fun onForeground() {
        if (backgroundedAt != 0L && SystemClock.elapsedRealtime() - backgroundedAt > LOCK_AFTER_MS) {
            locked.value = true
        }
        backgroundedAt = 0L
    }
    fun lock() { locked.value = true }
    fun unlock() { locked.value = false }
}
