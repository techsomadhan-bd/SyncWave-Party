package com.techsomadhan.syncwave.network

import com.techsomadhan.syncwave.model.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class PartyApiClient {
    private val baseUrl = "https://syncwave-party-api.tatechsomadhan-ai-hub.workers.dev"
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    private fun parseJsonSafe(raw: String): JSONObject? =
        runCatching { JSONObject(raw) }.getOrNull()

    suspend fun checkHealth(): Boolean = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url("$baseUrl/api/health").get().build()
            client.newCall(req).execute().use { it.isSuccessful }
        } catch (_: Exception) {
            false
        }
    }

    suspend fun fetchPublicParties(): List<PartyInfo> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url("$baseUrl/api/parties").get().build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = parseJsonSafe(raw) ?: return@withContext emptyList()
                val arr = obj.optJSONArray("parties") ?: return@withContext emptyList()
                val list = mutableListOf<PartyInfo>()
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { list.add(parseParty(it)) }
                }
                list
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    suspend fun createParty(
        title: String,
        hostName: String,
        hostPeerId: String,
        visibility: String,
        approvalRequired: Boolean,
        methods: InviteMethods
    ): Result<PartyInfo> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("title", title.ifBlank { "SyncWave Party" })
                put("hostName", hostName.ifBlank { "Host" })
                val safePeer = hostPeerId.filter { it.isLetterOrDigit() || it == '-' || it == '_' }
                    .let { if (it.length >= 6) it.take(48) else "sw" + java.util.UUID.randomUUID().toString().replace("-", "").take(16) }
                put("hostPeerId", safePeer)
                put("peerId", safePeer)
                put("visibility", visibility)
                put("approvalRequired", approvalRequired)
                put("inviteMethods", JSONObject().apply {
                    put("code", methods.code)
                    put("link", methods.link)
                    put("qr", methods.qr)
                })
            }
            val req = Request.Builder()
                .url("$baseUrl/api/parties")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = parseJsonSafe(raw)
                if (res.isSuccessful && obj != null && obj.optBoolean("ok") && !obj.isNull("party")) {
                    Result.success(parseParty(obj.getJSONObject("party")))
                } else {
                    val msg = obj?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: "HTTP ${res.code}: ${raw.take(120).ifBlank { "Empty response" }}"
                    Result.failure(Exception(msg))
                }
            }
        } catch (e: Exception) {
            Result.failure(Exception(e.message ?: "Network error"))
        }
    }

    suspend fun lookupCode(code: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val clean = code.trim().uppercase()
            val req = Request.Builder().url("$baseUrl/api/lookup?code=$clean").get().build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = parseJsonSafe(raw)
                if (res.isSuccessful && obj != null && obj.optBoolean("ok") && obj.optString("partyId").isNotBlank()) {
                    Result.success(obj.getString("partyId"))
                } else {
                    val msg = obj?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: "HTTP ${res.code}: Party not found"
                    Result.failure(Exception(msg))
                }
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun joinParty(
        partyId: String,
        peerId: String,
        name: String,
        method: String
    ): Result<Pair<String, PartyInfo?>> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("peerId", peerId)
                put("name", name)
                put("method", method)
            }
            val req = Request.Builder()
                .url("$baseUrl/api/parties/$partyId/join")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = parseJsonSafe(raw)
                if (!res.isSuccessful || obj == null || !obj.optBoolean("ok")) {
                    val msg = obj?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: "HTTP ${res.code}: Join rejected"
                    return@withContext Result.failure(Exception(msg))
                }
                val status = obj.optString("status", "joined")
                val party = if (!obj.isNull("party")) parseParty(obj.getJSONObject("party")) else null
                Result.success(status to party)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun updateSettings(
        partyId: String,
        ownerToken: String,
        visibility: String,
        locked: Boolean,
        approvalRequired: Boolean,
        methods: InviteMethods
    ): Result<PartyInfo> = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply {
                put("ownerToken", ownerToken)
                put("visibility", visibility)
                put("locked", locked)
                put("approvalRequired", approvalRequired)
                put("inviteMethods", JSONObject().apply {
                    put("code", methods.code)
                    put("link", methods.link)
                    put("qr", methods.qr)
                })
            }
            val req = Request.Builder()
                .url("$baseUrl/api/parties/$partyId/settings")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string().orEmpty()
                val obj = parseJsonSafe(raw)
                if (res.isSuccessful && obj != null && obj.optBoolean("ok") && !obj.isNull("party")) {
                    Result.success(parseParty(obj.getJSONObject("party")))
                } else {
                    val msg = obj?.optString("error")?.takeIf { it.isNotBlank() }
                        ?: "HTTP ${res.code}: Settings update failed"
                    Result.failure(Exception(msg))
                }
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun sendPresence(partyId: String, peerId: String): PartyInfo? = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply { put("peerId", peerId) }
            val req = Request.Builder()
                .url("$baseUrl/api/parties/$partyId/presence")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { res ->
                val obj = parseJsonSafe(res.body?.string().orEmpty()) ?: return@withContext null
                if (obj.optBoolean("ok") && !obj.isNull("party")) parseParty(obj.getJSONObject("party")) else null
            }
        } catch (_: Exception) {
            null
        }
    }

    suspend fun leaveParty(partyId: String, peerId: String) = withContext(Dispatchers.IO) {
        try {
            val payload = JSONObject().apply { put("peerId", peerId) }
            val req = Request.Builder()
                .url("$baseUrl/api/parties/$partyId/leave")
                .post(payload.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().close()
        } catch (_: Exception) {}
    }

    private fun parseParty(o: JSONObject): PartyInfo {
        val mObj = o.optJSONObject("inviteMethods")
        val methods = InviteMethods(
            code = mObj?.optBoolean("code", true) ?: true,
            link = mObj?.optBoolean("link", true) ?: true,
            qr = mObj?.optBoolean("qr", true) ?: true
        )
        val membersList = mutableListOf<MemberInfo>()
        val memArr = o.optJSONArray("members")
        val memObj = o.optJSONObject("members")
        if (memArr != null) {
            for (i in 0 until memArr.length()) {
                val m = memArr.optJSONObject(i) ?: continue
                val roleStr = m.optString("role", "MEMBER").uppercase()
                val role = runCatching { MemberRole.valueOf(roleStr) }.getOrDefault(MemberRole.MEMBER)
                membersList.add(
                    MemberInfo(
                        peerId = m.optString("peerId", "guest-$i"),
                        name = m.optString("name", "Guest"),
                        role = role
                    )
                )
            }
        } else if (memObj != null) {
            val keys = memObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val m = memObj.optJSONObject(k) ?: continue
                val roleStr = m.optString("role", "MEMBER").uppercase()
                val role = runCatching { MemberRole.valueOf(roleStr) }.getOrDefault(MemberRole.MEMBER)
                membersList.add(MemberInfo(peerId = k, name = m.optString("name", "Guest"), role = role))
            }
        }
        return PartyInfo(
            partyId = o.optString("partyId"),
            partyCode = o.optString("partyCode"),
            ownerToken = o.optString("ownerToken", ""),
            title = o.optString("title", "SyncWave Party"),
            hostName = o.optString("hostName", "Host"),
            hostPeerId = o.optString("hostPeerId", ""),
            visibility = o.optString("visibility", "public"),
            locked = o.optBoolean("locked", false),
            approvalRequired = o.optBoolean("approvalRequired", false),
            inviteMethods = methods,
            memberCount = o.optInt("memberCount", membersList.size.coerceAtLeast(1)),
            members = membersList
        )
    }
}
