// Signs an aligned APK with APK Signature Scheme v2 and verifies the result (apksig library).
// v2 alone is complete for minSdk >= 24 (Android 7+); the legacy v1 JAR signature is only needed below that.
// usage: java -cp apksig.jar:. Sign <keystore.p12> <storepass> <alias> <in.apk> <out.apk> <minSdk>
import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;

import java.io.File;
import java.io.FileInputStream;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class Sign {
    public static void main(String[] a) throws Exception {
        char[] pass = a[1].toCharArray();
        KeyStore ks = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(a[0])) { ks.load(in, pass); }
        PrivateKey key = (PrivateKey) ks.getKey(a[2], pass);
        List<X509Certificate> certs = new ArrayList<>();
        for (Certificate c : ks.getCertificateChain(a[2])) certs.add((X509Certificate) c);
        int minSdk = Integer.parseInt(a[5]);
        File in = new File(a[3]), out = new File(a[4]);
        ApkSigner.SignerConfig cfg = new ApkSigner.SignerConfig.Builder("LODOS", key, certs).build();
        new ApkSigner.Builder(Collections.singletonList(cfg))
                .setInputApk(in).setOutputApk(out)
                .setV1SigningEnabled(false).setV2SigningEnabled(true)
                .setMinSdkVersion(minSdk)
                .setCreatedBy("lodos-build")
                .build().sign();
        ApkVerifier.Result r = new ApkVerifier.Builder(out).setMinCheckedPlatformVersion(minSdk).build().verify();
        System.out.println("verified=" + r.isVerified() + " v1=" + r.isVerifiedUsingV1Scheme() + " v2=" + r.isVerifiedUsingV2Scheme());
        for (ApkVerifier.IssueWithParams e : r.getErrors()) System.out.println("ERROR " + e);
        for (ApkVerifier.IssueWithParams w : r.getWarnings()) System.out.println("WARN " + w);
        if (!r.isVerified()) System.exit(1);
    }
}
