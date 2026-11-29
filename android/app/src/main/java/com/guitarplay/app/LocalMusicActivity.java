package com.guitarplay.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.*;
import android.provider.OpenableColumns;
import android.util.Rational;
import android.view.*;
import android.widget.*;

import androidx.media3.common.*;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import androidx.media3.ui.PlayerView;
import com.google.common.util.concurrent.ListenableFuture;
import java.util.concurrent.ExecutionException;

public final class LocalMusicActivity extends Activity {
    private static final int PICK_MEDIA = 21;
    private ListenableFuture<MediaController> connection;
    private MediaController player;
    private MediaItem pending;
    private PlayerView video;
    private LinearLayout layout;
    private TextView track, status;
    private Button toggle, stop;
    private boolean picking;
    private int padding;
    private final Player.Listener listener = new Player.Listener() {
        @Override public void onEvents(Player source, Player.Events events) { render(); }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(0xff101010);
        padding = (int)(20 * getResources().getDisplayMetrics().density);
        layout.setPadding(padding, padding, padding, padding);
        if (Build.VERSION.SDK_INT >= 35) layout.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            if (!inPip()) layout.setPadding(padding + bars.left, padding + bars.top, padding + bars.right, padding + bars.bottom);
            return insets;
        });
        button("Back", v -> finish());
        TextView heading = label(28);
        heading.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        heading.setText("Local music & videos");
        video = new PlayerView(this);
        video.setUseController(false);
        layout.addView(video, -1, getResources().getDisplayMetrics().heightPixels / 3);
        track = label(19);
        status = label(15);
        button("Choose audio or video file", v -> {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"audio/*","video/*"});
            try { picking = true; render(); startActivityForResult(pick, PICK_MEDIA); }
            catch (ActivityNotFoundException ex) { picking = false; render(); status.setText("File picker unavailable"); }
        });
        button("Open media stream", v -> chooseStream());
        toggle = button("Play", v -> {
            if (player == null) return;
            if (player.getPlayWhenReady() && player.getPlayerError() == null && player.getPlaybackState() != Player.STATE_ENDED) player.pause();
            else {
                if (player.getPlaybackState() == Player.STATE_ENDED) player.seekToDefaultPosition();
                player.prepare();
                player.play();
            }
        });
        stop = button("Stop", v -> {
            if (player != null) { player.pause(); player.stop(); player.seekToDefaultPosition(); }
        });
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(layout);
        setContentView(scroll);
        render();
    }

    private TextView label(int size) {
        TextView view = new TextView(this);
        view.setTextSize(size);
        view.setPadding(0, 12, 0, 12);
        layout.addView(view);
        return view;
    }
    private Button button(String name, View.OnClickListener action) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(name);
        button.setOnClickListener(action);
        layout.addView(button);
        return button;
    }

    private void chooseStream() {
        EditText input = new EditText(this);
        input.setSingleLine();
        input.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://");
        AlertDialog dialog = new AlertDialog.Builder(this).setTitle("Open media stream")
            .setMessage("Enter a direct HTTPS link to media you own or have permission to play.")
            .setView(input).setNegativeButton("Cancel", null).setPositiveButton("Play", null).create();
        dialog.setOnShowListener(d -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            Uri uri = Uri.parse(input.getText().toString().trim());
            if (!MediaStreams.allows(uri)) { input.setError("Use a direct HTTPS media link outside YouTube."); return; }
            open(LocalMusicService.item(uri, uri.getHost()));
            dialog.dismiss();
        }));
        dialog.show();
    }

    @Override protected void onStart() {
        super.onStart();
        SessionToken token = new SessionToken(this, new ComponentName(this, LocalMusicService.class));
        ListenableFuture<MediaController> future = new MediaController.Builder(this, token).buildAsync();
        connection = future;
        future.addListener(() -> {
            if (future != connection) return;
            try {
                player = future.get();
                player.addListener(listener);
                video.setPlayer(player);
                if (pending != null) open(pending);
                render();
            } catch (ExecutionException ex) { status.setText("Playback service unavailable"); }
              catch (InterruptedException ex) { Thread.currentThread().interrupt(); }
        }, command -> runOnUiThread(command));
    }

    @Override protected void onStop() {
        if (player != null) { video.setPlayer(null); player.removeListener(listener); player = null; }
        ListenableFuture<MediaController> old = connection;
        connection = null;
        if (old != null) MediaController.releaseFuture(old);
        super.onStop();
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_MEDIA) return;
        picking = false;
        render();
        if (result != RESULT_OK || data == null || data.getData() == null) return;
        Uri uri = data.getData();
        if (!"content".equals(uri.getScheme())) return;
        try { getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION); }
        catch (SecurityException ignored) { }
        String title = "Local media";
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) title = c.getString(0);
        } catch (RuntimeException ignored) { }
        open(LocalMusicService.item(uri, title));
    }

    private void open(MediaItem item) {
        if (player == null) { pending = item; return; }
        pending = null;
        player.setMediaItem(item);
        player.prepare();
        player.play();
    }

    private boolean inPip() { return Build.VERSION.SDK_INT >= 26 && isInPictureInPictureMode(); }
    private boolean hasVideo() {
        return player != null && player.getCurrentTracks().isTypeSelected(C.TRACK_TYPE_VIDEO);
    }
    private boolean supportsPip() {
        return Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }
    private boolean allowPip() { return !picking && hasVideo() && player.isPlaying(); }
    private PictureInPictureParams pipParams() {
        VideoSize size = player == null ? VideoSize.UNKNOWN : player.getVideoSize();
        float ratio = size.height == 0 ? 16f/9 : size.width * size.pixelWidthHeightRatio / size.height;
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(Math.round(1000 * Math.min(2.38f, Math.max(0.42f, ratio))), 1000));
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(allowPip());
        return b.build();
    }
    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (supportsPip() && Build.VERSION.SDK_INT < 31 && !isFinishing() && allowPip()) enterPictureInPictureMode(pipParams());
    }
    @Override public void onPictureInPictureModeChanged(boolean pip, Configuration config) {
        super.onPictureInPictureModeChanged(pip, config);
        int pad = pip ? 0 : padding;
        layout.setPadding(pad, pad, pad, pad);
        layout.requestApplyInsets();
        video.setLayoutParams(new LinearLayout.LayoutParams(-1, pip ? -1 : getResources().getDisplayMetrics().heightPixels / 3));
        for (int i = 0; i < layout.getChildCount(); i++) layout.getChildAt(i).setVisibility(pip ? View.GONE : View.VISIBLE);
        render();
    }

    private void render() {
        boolean active = player != null && player.getCurrentMediaItem() != null;
        boolean playing = active && player.isPlaying();
        video.setVisibility(hasVideo() || inPip() ? View.VISIBLE : View.GONE);
        video.setKeepScreenOn(hasVideo() && playing);
        track.setText(active ? player.getMediaMetadata().title : "");
        boolean error = active && player.getPlayerError() != null;
        String message = "Choose a file or open a media stream.";
        if (active) {
            if (error) message = "Unable to play this media. Check the file or stream link.";
            else if (playing) message = "Playing";
            else if (player.getPlaybackState() == Player.STATE_BUFFERING) message = "Loading…";
            else message = "Ready";
        }
        status.setText(message);
        toggle.setText(active && player.getPlayWhenReady() && !error && player.getPlaybackState() != Player.STATE_ENDED ? "Pause" : "Play");
        toggle.setEnabled(active);
        stop.setEnabled(active);
        if (supportsPip()) setPictureInPictureParams(pipParams());
    }
}
