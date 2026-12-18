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
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .build()

    suspend fun checkHealth(): Boolean = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url("$baseUrl/api/health").get().build()
            client.newCall(req).execute().use { it.isSuccessful }
        } catch (e: Exception) {
            false
        }
    }

    suspend fun fetchPublicParties(): List<PartyInfo> = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder().url("$baseUrl/api/parties").get().build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string() ?: return@withContext emptyList()
                val obj = JSONObject(raw)
                val arr = obj.optJSONArray("parties") ?: return@withContext emptyList()
                val list = mutableListOf<PartyInfo>()
                for (i in 0 until arr.length()) {
                    list.add(parseParty(arr.getJSONObject(i)))
                }
                list
            }
        } catch (e: Exception) {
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
                put("title", title)
                put("hostName", hostName)
                put("hostPeerId", hostPeerId)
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
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (obj.optBoolean("ok")) {
                    Result.success(parseParty(obj.getJSONObject("party")))
                } else {
                    Result.failure(Exception(obj.optString("error", "Create failed")))
                }
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun lookupCode(code: String): Result<String> = withContext(Dispatchers.IO) {
        try {
            val clean = code.trim().uppercase()
            val req = Request.Builder().url("$baseUrl/api/lookup?code=$clean").get().build()
            client.newCall(req).execute().use { res ->
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (obj.optBoolean("ok")) Result.success(obj.getString("partyId"))
                else Result.failure(Exception(obj.optString("error", "Party not found")))
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun joinParty(partyId: String, peerId: String, name: String, method: String): Result<Pair<String, PartyInfo?>> =
        withContext(Dispatchers.IO) {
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
                    val obj = JSONObject(res.body?.string() ?: "{}")
                    if (!obj.optBoolean("ok")) {
                        return@withContext Result.failure(Exception(obj.optString("error", "Join rejected")))
                    }
                    val status = obj.optString("status", "joined")
                    val party = if (obj.has("party")) parseParty(obj.getJSONObject("party")) else null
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
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (obj.optBoolean("ok")) Result.success(parseParty(obj.getJSONObject("party")))
                else Result.failure(Exception(obj.optString("error", "Settings update failed")))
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
                val obj = JSONObject(res.body?.string() ?: "{}")
                if (obj.optBoolean("ok") && obj.has("party")) parseParty(obj.getJSONObject("party")) else null
            }
        } catch (e: Exception) {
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
        val memJson = o.optJSONObject("members")
        if (memJson != null) {
            val keys = memJson.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val m = memJson.getJSONObject(k)
                val roleStr = m.optString("role", "member").uppercase()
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
