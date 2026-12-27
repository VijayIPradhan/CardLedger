package com.imvj.cardledger.data.net

import com.imvj.cardledger.BuildConfig
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit

object NetworkModule {
    /**
     * @param onMutation invoked after every successful non-GET data mutation.
     * @param onUnauthorized invoked when a protected endpoint returns HTTP 401 (expired/revoked JWT).
     */
    @OptIn(ExperimentalSerializationApi::class)
    fun create(
        tokenProvider: () -> String?,
        onMutation: () -> Unit = {},
        onUnauthorized: () -> Unit = {},
    ): ApiService {
        val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .addInterceptor(AuthInterceptor(tokenProvider))
            .addInterceptor { chain ->
                val request = chain.request()
                val path = request.url.encodedPath
                val isAuth = path.endsWith("/auth/login") ||
                    path.endsWith("/auth/register") ||
                    path.endsWith("/auth/google")
                val isReadLikePost = isAuth || path.endsWith("/sms/parse/ai")
                val response = chain.proceed(request)
                if (response.code == 401 && !isAuth) {
                    onUnauthorized()
                } else if (response.isSuccessful && request.method != "GET" && !isReadLikePost) {
                    onMutation()
                }
                response
            }
            .build()
        return Retrofit.Builder()
            .baseUrl(BuildConfig.API_BASE_URL)
            .client(client)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(ApiService::class.java)
    }
}
