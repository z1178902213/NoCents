package cn.jianzhang.app;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

/** No ledger client, credentials, configurable URLs or paths enter the updater. */
final class ReleasePackage {
    static final String LATEST = "https://api.github.com/repos/z1178902213/NoCents/releases/latest";
    private static final String ASSETS = "https://github.com/z1178902213/NoCents/releases/download/v";
    private static final Pattern VERSION = Pattern.compile("(?:0|[1-9][0-9]{0,5})(?:\\.(?:0|[1-9][0-9]{0,5})){2}");
    private static final int LIMIT = 128 * 1024 * 1024;
    private volatile boolean cancelled;
    private volatile HttpsURLConnection active;

    interface Progress { void accept(int bytes); }
    static final class Invalid extends IOException {
        Invalid(String message) { super(message); }
    }

    static String name(String id, String version) {
        if (version == null || !VERSION.matcher(version).matches()) throw new IllegalArgumentException();
        if ("cn.jianzhang.app".equals(id)) return "NoCents-" + version + ".apk";
        if ("cn.jianzhang.app.receiptqa".equals(id)) return "NoCents-" + version + "-receiptqa.apk";
        throw new IllegalArgumentException();
    }

    static boolean newer(String target, String installed) {
        if (!VERSION.matcher(target).matches() || !VERSION.matcher(installed).matches()) return false;
        String[] a = target.split("\\."), b = installed.split("\\.");
        for (int i = 0; i < 3; i++) {
            int delta = Integer.parseInt(a[i]) - Integer.parseInt(b[i]);
            if (delta != 0) return delta > 0;
        }
        return false;
    }

    static boolean allowed(URL url) {
        String host = url.getHost();
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null &&
            (url.getPort() == -1 || url.getPort() == 443) && ("github.com".equals(host) ||
            "api.github.com".equals(host) || "release-assets.githubusercontent.com".equals(host) ||
            "objects.githubusercontent.com".equals(host));
    }

    void cancel() {
        cancelled = true;
        HttpsURLConnection connection = active;
        if (connection != null) connection.disconnect();
    }

    boolean cancelled() { return cancelled; }

    private void ensureActive() throws InterruptedIOException {
        if (cancelled || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
    }

    private HttpsURLConnection open(String address, int max) throws IOException {
        URL url = new URL(address);
        for (int redirects = 0; redirects <= 4 && allowed(url); redirects++) {
            ensureActive();
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
            active = connection;
            boolean keep = false;
            try {
                connection.setInstanceFollowRedirects(false);
                connection.setUseCaches(false);
                connection.setConnectTimeout(12000);
                connection.setReadTimeout(20000);
                connection.setRequestProperty("User-Agent", "NoCents-Android");
                connection.setRequestProperty("Accept-Encoding", "identity");
                int status = connection.getResponseCode();
                if (status == 200) {
                    if (connection.getContentLength() > max) throw new Invalid("文件过大，已停止下载");
                    keep = true;
                    return connection;
                }
                String location = connection.getHeaderField("Location");
                if ((status == 301 || status == 302 || status == 303 || status == 307 || status == 308) && location != null) {
                    url = new URL(url, location);
                } else if (status == 403 || status == 429) {
                    throw new Invalid("GitHub 暂时限制访问，请稍后再试");
                } else {
                    throw new IOException("HTTP " + status);
                }
            } finally {
                if (!keep) connection.disconnect();
            }
        }
        throw new Invalid("下载地址异常，已停止");
    }

    private String text(String url, int max) throws IOException {
        HttpsURLConnection connection = open(url, max);
        try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = in.read(buffer)) != -1) {
                ensureActive();
                if (out.size() + count > max) throw new Invalid("更新信息过大");
                out.write(buffer, 0, count);
            }
            return out.toString("UTF-8");
        } finally {
            active = null;
            connection.disconnect();
        }
    }

    String latest() throws IOException {
        return text(LATEST, 512 * 1024);
    }

    static String checksum(String body, String name) throws IOException {
        String[] pair = body.trim().split("[ \\t]+", 2);
        if (pair.length != 2 || !name.equals(pair[1]) || !pair[0].matches("[a-fA-F0-9]{64}")) {
            throw new Invalid("校验文件与安装包不匹配");
        }
        return pair[0].toLowerCase(Locale.ROOT);
    }

    String digest(String id, String version, String expected) throws IOException {
        String name = name(id, version);
        if (expected.isEmpty()) return checksum(text(ASSETS + version + "/" + name + ".sha256", 1024), name);
        if (!expected.matches("[a-f0-9]{64}")) throw new Invalid("安装包缺少有效校验值");
        return expected;
    }

    void download(String id, String version, File file, int size, String digest, Progress progress) throws IOException {
        String name = name(id, version);
        if (size < 1 || size > LIMIT) throw new Invalid("安装包大小异常");
        HttpsURLConnection connection = open(ASSETS + version + "/" + name, size);
        try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
            copyVerified(in, out, size, digest, progress);
        } finally {
            active = null;
            connection.disconnect();
        }
    }

    void verify(File file, int size, String digest) throws IOException {
        if (file.length() != size) throw new Invalid("安装包已失效，请重新下载");
        try (FileInputStream in = new FileInputStream(file)) {
            copyVerified(in, null, size, digest, n -> {});
        }
    }

    void copyVerified(InputStream in, OutputStream out, int size, String digest, Progress progress) throws IOException {
        if (size < 1 || size > LIMIT || !digest.matches("[a-f0-9]{64}")) throw new Invalid("安装包信息无效");
        MessageDigest sha;
        try { sha = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IOException(e); }
        int total = 0, last = -1;
        byte[] buffer = new byte[32768];
        int count;
        ensureActive();
        while ((count = in.read(buffer)) != -1) {
            ensureActive();
            total += count;
            if (total > size) throw new Invalid("下载大小与发布信息不符");
            sha.update(buffer, 0, count);
            if (out != null) out.write(buffer, 0, count);
            int percent = (int) (100L * total / size);
            if (percent > last) {
                progress.accept(total);
                last = percent;
            }
        }
        ensureActive();
        if (total != size) throw new Invalid("下载不完整，请重新下载");
        byte[] hash = sha.digest();
        StringBuilder hex = new StringBuilder(64);
        for (byte part : hash) hex.append(String.format(Locale.ROOT, "%02x", part & 255));
        if (!digest.contentEquals(hex)) throw new Invalid("安装包校验失败，请重新下载");
    }
}
