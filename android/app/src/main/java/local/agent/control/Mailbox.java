package local.agent.control;

import android.text.Html;
import java.util.Date;
import java.util.Locale;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.mail.Address;
import javax.mail.BodyPart;
import javax.mail.Folder;
import javax.mail.Message;
import javax.mail.Multipart;
import javax.mail.Part;
import javax.mail.Session;
import javax.mail.Store;
import javax.mail.internet.InternetAddress;
import org.json.JSONObject;

/** Read-only TLS mailbox lookup. MIME decoding is delegated to Android JavaMail. */
final class Mailbox {
    static JSONObject read(JSONObject settings) throws Exception {
        String server = settings.getString("host").trim();
        if (!server.matches("[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?"))
            throw new IllegalArgumentException("Неверный IMAP-сервер");
        String root = SiteBrowser.host(settings.getString("site"));
        long since = settings.getLong("since");
        Properties p = new Properties();
        p.setProperty("mail.imaps.ssl.enable", "true");
        p.setProperty("mail.imaps.ssl.checkserveridentity", "true");
        p.setProperty("mail.imaps.connectiontimeout", "12000");
        p.setProperty("mail.imaps.timeout", "12000");
        p.setProperty("mail.imaps.writetimeout", "12000");
        Store store = Session.getInstance(p).getStore("imaps");
        Folder inbox = null;
        try {
            store.connect(server, 993, settings.getString("email"), settings.getString("password"));
            inbox = store.getFolder("INBOX");
            inbox.open(Folder.READ_ONLY);
            int count = inbox.getMessageCount();
            for (int i = count; i > Math.max(0, count - 40); i--) {
                if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
                Message message = inbox.getMessage(i);
                Date received = message.getReceivedDate();
                if (received == null || received.getTime() < since || message.getSize() > 1024 * 1024) continue;
                // Conservative matching: third-party mailers require manual confirmation.
                if (!senderMatches(message.getFrom(), root)) continue;
                String raw = body(message, 0);
                String text = (message.getSubject() == null ? "" : message.getSubject()) + "\n" +
                    Html.fromHtml(raw).toString();
                Matcher links = Pattern.compile("https://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE).matcher(raw.replace("&amp;", "&"));
                while (links.find()) {
                    String url = links.group().replaceAll("[).,;]+$", "");
                    if (SiteBrowser.allowed(url, root) &&
                        url.toLowerCase(Locale.ROOT).matches(".*(?:verif|confirm|activat|validate|auth|token).*"))
                        return new JSONObject().put("link", url);
                }
                Matcher codes = Pattern.compile(
                    "(?i)(?:code|код|验证码|verification|подтверждени[яе])[^\\p{L}\\d]{0,30}([A-Z0-9]{4,8})(?![A-Z0-9])"
                ).matcher(text);
                if (codes.find() && codes.group(1).matches(".*\\d.*")) return new JSONObject().put("code", codes.group(1));
                Matcher numeric = Pattern.compile("(?<!\\d)(\\d{6})(?!\\d)").matcher(text);
                if (numeric.find()) return new JSONObject().put("code", numeric.group(1));
            }
            return new JSONObject().put("reason", "Нового письма от домена сайта нет. Проверьте почту вручную или повторите через «Продолжить».");
        } finally {
            if (inbox != null && inbox.isOpen()) try { inbox.close(false); } catch (Exception ignored) { }
            if (store.isConnected()) store.close();
        }
    }

    private static boolean senderMatches(Address[] from, String root) {
        if (from == null) return false;
        for (Address a : from) {
            if (!(a instanceof InternetAddress)) continue;
            String address = ((InternetAddress) a).getAddress();
            int at = address.lastIndexOf('@');
            if (at < 0) continue;
            String domain = address.substring(at + 1).toLowerCase(Locale.ROOT);
            if (domain.equals(root) || domain.endsWith("." + root)) return true;
        }
        return false;
    }

    private static String body(Part part, int depth) throws Exception {
        if (depth > 8 || part.getSize() > 1024 * 1024) return "";
        Object content = part.getContent(); // Decodes charset, base64 and quoted-printable.
        if (part.isMimeType("text/plain") || part.isMimeType("text/html")) {
            String text = String.valueOf(content);
            return text.substring(0, Math.min(text.length(), 60000));
        }
        if (content instanceof Multipart) {
            Multipart multi = (Multipart) content;
            StringBuilder text = new StringBuilder();
            for (int i = 0; i < Math.min(multi.getCount(), 20) && text.length() < 60000; i++) {
                BodyPart child = multi.getBodyPart(i);
                if (!Part.ATTACHMENT.equalsIgnoreCase(child.getDisposition())) text.append(body(child, depth + 1)).append('\n');
            }
            return text.substring(0, Math.min(text.length(), 60000));
        }
        return "";
    }
}
