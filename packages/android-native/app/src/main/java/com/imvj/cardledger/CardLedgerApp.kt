package com.imvj.cardledger

import android.app.Application
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import com.imvj.cardledger.ui.lock.AppLock
import com.imvj.cardledger.util.NotificationHelper

class CardLedgerApp : Application() {
    lateinit var container: AppContainer
        private set
    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)

        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStop(owner: LifecycleOwner) { AppLock.onBackground() }
            override fun onStart(owner: LifecycleOwner) { AppLock.onForeground() }
        })

        // Initialize notification channels for FCM and local notifications
        NotificationHelper.createNotificationChannels(this)
    }
}
