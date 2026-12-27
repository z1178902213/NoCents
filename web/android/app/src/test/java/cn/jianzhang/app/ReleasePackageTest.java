package cn.jianzhang.app;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

public class ReleasePackageTest {
    private static final String ID = "cn.jianzhang.app";
    private static final String SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    private static final String NAME = "NoCents-1.10.0.apk";

    @Test public void fixedProjectAndPackageOnly() {
        assertEquals(NAME, ReleasePackage.name(ID, "1.10.0"));
        assertEquals("NoCents-1.10.0-receiptqa.apk", ReleasePackage.name(ID + ".receiptqa", "1.10.0"));
        assertThrows(IllegalArgumentException.class, () -> ReleasePackage.name("foreign", "1.10.0"));
        for (String v : new String[] { null, "v1.2.3", "../2.0.0", "1.2.3-beta", "1.02.3", "1.0.0\n" }) {
            assertThrows(IllegalArgumentException.class, () -> ReleasePackage.name(ID, v));
        }
        assertTrue(ReleasePackage.newer("1.10.0", "1.9.2"));
        assertFalse(ReleasePackage.newer("1.10.0", "1.10.0"));
        assertFalse(ReleasePackage.newer("1.8.0", "2.0.0"));
    }

    @Test public void followOnlyGitHubHttps() throws Exception {
        assertTrue(ReleasePackage.allowed(new URL("https://release-assets.githubusercontent.com/download?id=1")));
        assertTrue(ReleasePackage.allowed(new URL(ReleasePackage.LATEST)));
        for (String bad : new String[] { "http://github.com/a", "https://github.com.bad.example/a", "https://github.com:8080/a",
            "https://evil@github.com/a", "https://github.com@evil.example/a", "https://other.githubusercontent.com/a" }) {
            assertFalse(ReleasePackage.allowed(new URL(bad)));
        }
    }

    @Test public void checksumIsBoundToExactFilename() throws Exception {
        assertEquals(SHA, ReleasePackage.checksum(SHA + "  " + NAME + "\r\n", NAME));
        assertThrows(IOException.class, () -> ReleasePackage.checksum(SHA + "  other.apk", NAME));
        assertThrows(IOException.class, () -> ReleasePackage.checksum(SHA + "  " + NAME + "\nextra", NAME));
        assertThrows(IOException.class, () -> ReleasePackage.checksum("123  " + NAME, NAME));
    }

    @Test public void correctLengthAndDigestRequiredBeforeInstall() throws Exception {
        assertEquals("abc", copy("abc", 3, SHA, false));
        assertThrows(IOException.class, () -> copy("aba", 3, SHA, false));
        assertThrows(IOException.class, () -> copy("abc", 4, SHA, false));
        assertThrows(IOException.class, () -> copy("abc", 2, SHA, false));
        assertThrows(IOException.class, () -> copy("abc", 3, "", false));
        assertThrows(IOException.class, () -> copy("abc", 3, SHA, true));
    }

    private String copy(String s, int length, String hex, boolean cancel) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ReleasePackage request = new ReleasePackage();
        if (cancel) request.cancel();
        request.copyVerified(new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8)), out, length, hex, n -> {});
        return out.toString("UTF-8");
    }
}
