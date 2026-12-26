package com.imvj.cardledger.data.store

import com.imvj.cardledger.domain.ParseResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

@Serializable
data class ReviewItem(val id: String, val parse: ParseResult, val cardId: String?)

class ReviewStore(private val prefs: PrefsStore, private val scope: CoroutineScope) {
    val queue = MutableStateFlow<List<ReviewItem>>(emptyList())
    private val persistMutex = Mutex()

    /**
     * Committed hashes — only items that were truly imported or queued.
     * This set is persisted and checked before processing SMS.
     */
    private val _committedHashes = Collections.newSetFromMap(ConcurrentHashMap<String, Boolean>())
    val committedHashes: Set<String> get() = _committedHashes

    suspend fun init() {
        val hashes = prefs.getProcessedHashes()
        _committedHashes.addAll(hashes)

        val json = prefs.getReviewQueueJson()
        if (json.isNotBlank() && json != "[]") {
            try {
                val items = Json.decodeFromString<List<ReviewItem>>(json)
                queue.value = items
            } catch (e: Exception) {
                e.printStackTrace()
            }
        }
    }

    fun enqueue(item: ReviewItem) {
        queue.update { it + item }
        _committedHashes.add(item.parse.dedupeHash)
        persist()
    }

    /** Adds a hash for an actually imported/queued item (persisted across app restarts). */
    fun addCommittedHash(h: String) {
        _committedHashes.add(h)
        persistHashes()
    }

    fun remove(id: String) {
        queue.update { list -> list.filterNot { it.id == id } }
        persistQueue()
    }

    suspend fun clear() {
        persistMutex.withLock {
            queue.value = emptyList()
            _committedHashes.clear()
            prefs.setProcessedHashes(emptySet())
            prefs.setReviewQueueJson("[]")
        }
    }

    private fun persist() {
        persistHashes()
        persistQueue()
    }

    private fun persistHashes() {
        scope.launch {
            persistMutex.withLock {
                prefs.setProcessedHashes(_committedHashes.toSet())
            }
        }
    }

    private fun persistQueue() {
        scope.launch {
            persistMutex.withLock {
                try {
                    prefs.setReviewQueueJson(Json.encodeToString(queue.value))
                } catch (e: Exception) {
                    e.printStackTrace()
                }
            }
        }
    }
}

