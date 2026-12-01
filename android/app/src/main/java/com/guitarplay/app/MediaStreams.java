package com.guitarplay.app;

import android.content.Context;
import android.net.Uri;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.ContentDataSource;
import androidx.media3.common.MediaItem;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import java.io.IOException;
import java.util.Locale;
import okhttp3.OkHttpClient;

final class MediaStreams {
    static boolean allows(Uri uri) {
        try {
            java.net.URI parsed = new java.net.URI(uri.toString());
            String host = parsed.getHost();
            if (!"https".equalsIgnoreCase(parsed.getScheme()) || host == null || parsed.getUserInfo() != null) return false;
            host = host.toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
            for (String domain : new String[]{"youtube.com","youtu.be","googlevideo.com","youtube-nocookie.com","youtube.googleapis.com"}) {
                if (host.equals(domain) || host.endsWith("." + domain)) return false;
            }
            return true;
        } catch (java.net.URISyntaxException ex) { return false; }
    }

    static MediaSource.Factory sources(Context context) {
        // Check each HTTP request, including redirects and HLS child resources.
        OkHttpClient http = new OkHttpClient.Builder().addNetworkInterceptor(chain -> {
            if (!allows(Uri.parse(chain.request().url().toString()))) {
                throw new IOException("Unsupported media source");
            }
            return chain.proceed(chain.request());
        }).build();
        DataSource.Factory network = new OkHttpDataSource.Factory(http);
        DefaultMediaSourceFactory remote = new DefaultMediaSourceFactory(network);
        DefaultMediaSourceFactory documents = new DefaultMediaSourceFactory(() -> new ContentDataSource(context));
        return new MediaSource.Factory() {
            @Override public MediaSource createMediaSource(MediaItem item) {
                Uri uri = item.localConfiguration.uri;
                // Remote playlists and their segments only have access to the HTTP data source.
                return ("content".equals(uri.getScheme()) ? documents : remote).createMediaSource(item);
            }

            @Override public int[] getSupportedTypes() { return remote.getSupportedTypes(); }

            @Override public MediaSource.Factory setDrmSessionManagerProvider(DrmSessionManagerProvider provider) {
                remote.setDrmSessionManagerProvider(provider);
                documents.setDrmSessionManagerProvider(provider);
                return this;
            }

            @Override public MediaSource.Factory setLoadErrorHandlingPolicy(LoadErrorHandlingPolicy policy) {
                remote.setLoadErrorHandlingPolicy(policy);
                documents.setLoadErrorHandlingPolicy(policy);
                return this;
            }
        };
    }

    private MediaStreams() {}
}
