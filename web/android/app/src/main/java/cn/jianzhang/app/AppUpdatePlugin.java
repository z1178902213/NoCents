package cn.jianzhang.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicReference<ReleasePackage> downloading = new AtomicReference<>();

    @PluginMethod public void latest(PluginCall call) {
        worker.execute(() -> {
            try {
                call.resolve(new JSObject(new ReleasePackage().latest()));
            } catch (ReleasePackage.Invalid e) {
                call.reject(e.getMessage());
            } catch (Exception e) {
                call.reject("暂时无法读取 GitHub 版本信息，请检查网络后重试");
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= 28) {
            return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
        }
        return info.signatures;
    }

    @SuppressWarnings("deprecation")
    private PackageInfo installed() throws PackageManager.NameNotFoundException {
        Context context = getContext();
        return context.getPackageManager().getPackageInfo(context.getPackageName(), signatureFlag());
    }

    @SuppressWarnings("deprecation")
    private static int signatureFlag() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    @SuppressWarnings("deprecation")
    private void checkPackage(PackageInfo current, File apk, String version) throws ReleasePackage.Invalid {
        PackageInfo candidate = getContext().getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), signatureFlag());
        if (candidate == null || candidate.applicationInfo == null ||
            (candidate.applicationInfo.flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0 ||
            !current.packageName.equals(candidate.packageName) || !version.equals(candidate.versionName) ||
            !ReleasePackage.newer(version, current.versionName) ||
            PackageInfoCompat.getLongVersionCode(candidate) <= PackageInfoCompat.getLongVersionCode(current)) {
            throw new ReleasePackage.Invalid("安装包与当前渠道或版本不匹配");
        }
        Signature[] original = signers(current), next = signers(candidate);
        if (original == null || next == null || original.length == 0 || original.length != next.length ||
            !new HashSet<>(Arrays.asList(original)).equals(new HashSet<>(Arrays.asList(next)))) {
            throw new ReleasePackage.Invalid("安装包签名与本机不一致，已停止更新");
        }
    }

    private File cache() throws IOException {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
        return dir;
    }

    @PluginMethod public void download(PluginCall call) {
        ReleasePackage request = new ReleasePackage();
        if (!downloading.compareAndSet(null, request)) {
            call.reject("已有更新正在下载");
            return;
        }
        worker.execute(() -> {
            File temporary = null;
            try {
                PackageInfo current = installed();
                String version = call.getString("version", "");
                int size = call.getInt("size", 0);
                String name = ReleasePackage.name(current.packageName, version);
                if (!ReleasePackage.newer(version, current.versionName)) throw new ReleasePackage.Invalid("当前版本无需更新");
                File dir = cache();
                File target = new File(dir, name);
                String digest = request.digest(current.packageName, version, call.getString("digest", ""));
                // Reuse only a complete download of the same release. Never trust its filename alone.
                if (target.isFile()) {
                    try {
                        request.verify(target, size, digest);
                        checkPackage(current, target, version);
                        call.resolve(new JSObject().put("digest", digest));
                        return;
                    } catch (IOException e) {
                        if (request.cancelled()) throw e;
                        target.delete();
                    }
                }
                File[] old = dir.listFiles();
                if (old != null) for (File file : old) {
                    if (file.isFile() && file.getName().endsWith(".apk")) file.delete();
                }
                if (dir.getUsableSpace() < size + 1024L * 1024) throw new ReleasePackage.Invalid("可用空间不足，请清理后重试");
                temporary = File.createTempFile("partial-", ".apk", dir);
                request.download(current.packageName, version, temporary, size, digest, bytes ->
                    notifyListeners("progress", new JSObject().put("bytes", bytes).put("version", version)));
                checkPackage(current, temporary, version);
                if (request.cancelled() || !temporary.renameTo(target)) throw new IOException();
                call.resolve(new JSObject().put("digest", digest));
            } catch (Exception e) {
                if (request.cancelled()) call.reject("已取消下载", "CANCELLED");
                else if (e instanceof ReleasePackage.Invalid) call.reject(e.getMessage());
                else call.reject("下载未完成，请检查网络和可用空间后重试");
            } finally {
                if (temporary != null && temporary.exists()) temporary.delete();
                downloading.compareAndSet(request, null);
            }
        });
    }

    @PluginMethod public void cancel(PluginCall call) {
        ReleasePackage request = downloading.get();
        if (request != null) request.cancel();
        call.resolve();
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod public void permission(PluginCall call) {
        call.resolve(new JSObject().put("granted", canInstall()));
    }

    @PluginMethod public void openPermission(PluginCall call) {
        try {
            if (!canInstall()) {
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(settings);
            }
            call.resolve();
        } catch (RuntimeException e) {
            call.reject("请在系统设置中允许智账安装未知应用");
        }
    }

    @PluginMethod public void install(PluginCall call) {
        worker.execute(() -> {
            try {
                PackageInfo current = installed();
                String version = call.getString("version", "");
                File apk = new File(cache(), ReleasePackage.name(current.packageName, version));
                new ReleasePackage().verify(apk, call.getInt("size", 0), call.getString("digest", ""));
                checkPackage(current, apk, version);
                getActivity().runOnUiThread(() -> {
                    try {
                        if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                            call.reject("请回到智账后再点安装");
                            return;
                        }
                        if (!canInstall()) {
                            call.reject("请允许智账安装应用后再试", "PERMISSION");
                            return;
                        }
                        Uri uri = FileProvider.getUriForFile(getContext(), current.packageName + ".fileprovider", apk);
                        Intent intent = new Intent(Intent.ACTION_VIEW)
                            .setDataAndType(uri, "application/vnd.android.package-archive")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        getActivity().startActivity(intent);
                        call.resolve();
                    } catch (RuntimeException e) {
                        call.reject("无法打开系统安装器，请检查安装权限");
                    }
                });
            } catch (Exception e) {
                call.reject(e instanceof ReleasePackage.Invalid ? e.getMessage() : "安装包已失效，请重新下载", "INVALID");
            }
        });
    }

    @Override protected void handleOnDestroy() {
        ReleasePackage request = downloading.get();
        if (request != null) request.cancel();
        worker.shutdownNow();
        super.handleOnDestroy();
    }
}
