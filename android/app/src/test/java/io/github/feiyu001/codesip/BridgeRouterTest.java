package io.github.feiyu001.codesip;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public final class BridgeRouterTest {
  private static final String MAIN_URL = AssetPolicy.ORIGIN + "/index.html";
  private static final String SANDBOX_URL = AssetPolicy.ORIGIN + "/widget-sandbox.html";
  private static final String READER_URL = AssetPolicy.ORIGIN + "/local-reader.html";
  private static final String FOREIGN_URL = "https://evil.example/index.html";

  @Rule
  public TemporaryFolder temp = new TemporaryFolder();

  private PageState appPage;
  private QiqiBridge qiqi;
  private LanBridge lan;
  private BridgeRouter appRouter;

  private PageState readerPage;
  private BridgeRouter readerRouter;

  @Before
  public void setUp() throws Exception {
    File userdata = temp.newFolder("userdata");
    FileInbox inbox = new FileInbox();

    appPage = new PageState(null);
    appPage.set(MAIN_URL);
    qiqi = new QiqiBridge(appPage);
    lan = new LanBridge(appPage);
    appRouter = new BridgeRouter(
        appPage,
        false,
        new FileBridge(inbox, appPage, false, null, null),
        new StorageBridge(userdata, appPage),
        qiqi,
        lan,
        null);

    readerPage = new PageState(null);
    readerPage.set(READER_URL);
    readerRouter = new BridgeRouter(
        readerPage,
        true,
        new FileBridge(inbox, readerPage, true, null, null),
        null,
        null,
        null,
        null);
  }

  @After
  public void tearDown() {
    qiqi.shutdown();
    lan.shutdown();
  }

  private static String prompt(String op, Object... args) throws Exception {
    return BridgeRouter.PROMPT_PREFIX + payload(op, args);
  }

  private static String payload(String op, Object... args) throws Exception {
    JSONObject json = new JSONObject();
    json.put("op", op);
    JSONArray array = new JSONArray();
    for (Object arg : args) array.put(arg);
    json.put("args", array);
    return json.toString();
  }

  @Test
  public void webMessageRejectsNonMainFrameCalls() throws Exception {
    String msg = payload("lan.cancelAll");
    assertFalse(appRouter.handleWebMessage(msg, AssetPolicy.ORIGIN, false));
    assertTrue(appRouter.handleWebMessage(msg, AssetPolicy.ORIGIN, true));
  }

  @Test
  public void webMessageRejectsUntrustedOrOpaqueOrigins() throws Exception {
    String msg = payload("qiqi.cancel", "req-1");
    assertFalse(appRouter.handleWebMessage(msg, "null", true));
    assertFalse(appRouter.handleWebMessage(msg, null, true));
    assertFalse(appRouter.handleWebMessage(msg, "https://evil.example", true));
    assertFalse(appRouter.handleWebMessage(msg, AssetPolicy.ORIGIN + "/", true));
    assertTrue(appRouter.handleWebMessage(msg, AssetPolicy.ORIGIN, true));
  }

  @Test
  public void webMessageRejectsWhenPageStateIsUntrusted() throws Exception {
    appPage.set(FOREIGN_URL);
    assertFalse(appRouter.handleWebMessage(payload("lan.unpair"), AssetPolicy.ORIGIN, true));

    appPage.set(SANDBOX_URL);
    assertFalse(appRouter.handleWebMessage(payload("lan.unpair"), AssetPolicy.ORIGIN, true));

    appPage.set(READER_URL);
    assertFalse(appRouter.handleWebMessage(payload("lan.unpair"), AssetPolicy.ORIGIN, true));
  }

  @Test
  public void promptRejectsSandboxChildIframeAndForeignUrls() throws Exception {
    String storageVersion = prompt("storage.version");
    assertNull(appRouter.handlePrompt(SANDBOX_URL, storageVersion));
    assertNull(appRouter.handlePrompt(FOREIGN_URL, storageVersion));
    assertNull(appRouter.handlePrompt("about:blank", storageVersion));
    assertNull(appRouter.handlePrompt(null, storageVersion));
    assertNull(appRouter.handlePrompt(READER_URL, storageVersion));

    appPage.set(FOREIGN_URL);
    assertNull(appRouter.handlePrompt(MAIN_URL, storageVersion));
  }

  @Test
  public void promptAllowsTrustedMainFrameStorageAndBridgeOperations() throws Exception {
    String versionRaw = appRouter.handlePrompt(MAIN_URL, prompt("storage.version"));
    assertNotNull(versionRaw);
    JSONObject version = new JSONObject(versionRaw);
    assertTrue(version.getBoolean("ok"));
    assertEquals(1, version.getInt("value"));

    String writeRaw = appRouter.handlePrompt(MAIN_URL, prompt("storage.write", "notes.json", "{\"v\":1}"));
    assertNotNull(writeRaw);
    assertTrue(new JSONObject(writeRaw).getBoolean("value"));

    String readRaw = appRouter.handlePrompt(MAIN_URL, prompt("storage.read", "notes.json"));
    assertNotNull(readRaw);
    assertEquals("{\"v\":1}", new JSONObject(readRaw).getString("value"));

    String listRaw = appRouter.handlePrompt(MAIN_URL, prompt("storage.list"));
    assertNotNull(listRaw);
    assertEquals("[\"notes.json\"]", new JSONObject(listRaw).getString("value"));

    String removeRaw = appRouter.handlePrompt(MAIN_URL, prompt("storage.remove", "notes.json"));
    assertNotNull(removeRaw);
    assertTrue(new JSONObject(removeRaw).getBoolean("value"));

    String filesVersion = appRouter.handlePrompt(MAIN_URL, prompt("files.version"));
    assertEquals(1, new JSONObject(filesVersion).getInt("value"));

    String qiqiVersion = appRouter.handlePrompt(MAIN_URL, prompt("qiqi.version"));
    assertEquals(1, new JSONObject(qiqiVersion).getInt("value"));

    String lanVersion = appRouter.handlePrompt(MAIN_URL, prompt("lan.version"));
    assertEquals(1, new JSONObject(lanVersion).getInt("value"));
  }

  @Test
  public void localReaderRouterAllowsOnlyTrustedLocalFrameAndFilesBridge() throws Exception {
    String filesVersion = readerRouter.handlePrompt(READER_URL, prompt("files.version"));
    assertNotNull(filesVersion);
    assertEquals(1, new JSONObject(filesVersion).getInt("value"));

    // Main app URL and widget sandbox URL are rejected by LocalReaderActivity router.
    assertNull(readerRouter.handlePrompt(MAIN_URL, prompt("files.version")));
    assertNull(readerRouter.handlePrompt(SANDBOX_URL, prompt("files.version")));

    // Non-file bridges are never exposed on the local reader surface.
    String storageRes = readerRouter.handlePrompt(READER_URL, prompt("storage.version"));
    assertNotNull(storageRes);
    assertFalse(new JSONObject(storageRes).getBoolean("ok"));

    String qiqiRes = readerRouter.handlePrompt(READER_URL, prompt("qiqi.version"));
    assertNotNull(qiqiRes);
    assertFalse(new JSONObject(qiqiRes).getBoolean("ok"));

    String lanRes = readerRouter.handlePrompt(READER_URL, prompt("lan.version"));
    assertNotNull(lanRes);
    assertFalse(new JSONObject(lanRes).getBoolean("ok"));

    assertFalse(readerRouter.handleWebMessage(payload("lan.unpair"), AssetPolicy.ORIGIN, true));
    assertFalse(readerRouter.handleWebMessage(payload("files.version"), AssetPolicy.ORIGIN, false));
  }

  @Test
  public void attachMessageListenerHandlesNullWebViewGracefully() {
    assertFalse(appRouter.attachMessageListener(null));
  }
}
