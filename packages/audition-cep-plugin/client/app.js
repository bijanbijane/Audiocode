/**
 * AVAPARDAZ — ADOBE AUDITION CEP PANEL CLIENT (v1.0.0)
 *
 * Strictly communicates with the single AVAPARDAZ Local Companion Service over
 * loopback HMAC-authenticated IPC v2.0.0 with P-256 handshakes. Zero ASR inference logic is duplicated here.
 * Security: uses textContent / DOM construction only (never innerHTML with transcript data).
 */
(function () {
  "use strict";

  var MAX_CEP_TRANSFER_SLICE_BYTES = 192 * 1024; // 192 KiB raw slice (<= 256 KiB Companion network chunk limit)

  var JobLife = window.AvpCepJobLifecycle;
  if (!JobLife) {
    throw new Error("AvpCepJobLifecycle is required (load cepJobLifecycle.js before app.js)");
  }

  var state = {
    companionUrl: "http://127.0.0.1:47291/api/v2/companion",
    sessionId: null,
    sessionToken: null,
    cryptoIdentity: null,
    auditionHostVersion: null,
    cepTranscriptSchemaVersion: null,
    activeJobId: null,
    activeTransferId: null,
    transferCancelled: false,
    activeSourceIdentity: null,
    activeSourceIsAuditionDocument: false,
    currentAuditionSourceIdentity: null,
    pollTimer: null,
    reconnectTimer: null,
    jobLifecycle: JobLife.createInitialJobLifecycle(),
    selectedFile: null,
    selectedFileBase64: null,
    selectedFileName: "",
    segments: [],
    undoStack: [],
    redoStack: [],
  };

  function applyJobLifecycle(event) {
    state.jobLifecycle = JobLife.reduceJobLifecycle(state.jobLifecycle, event);
    var life = state.jobLifecycle;
    if (life.clearJobId) {
      state.activeJobId = null;
      state.activeSourceIdentity = null;
      state.activeSourceIsAuditionDocument = false;
      persistActiveJob();
    } else if (event && event.jobId) {
      state.activeJobId = event.jobId;
      persistActiveJob();
    }
    var startBtn = $("btnStartJob");
    var cancelBtn = $("btnCancelJob");
    var retryBtn = $("btnRetryJob");
    if (startBtn) startBtn.disabled = life.startDisabled;
    if (cancelBtn) cancelBtn.disabled = life.cancelDisabled;
    if (retryBtn) {
      retryBtn.hidden = !life.retryVisible;
      retryBtn.disabled = !life.retryVisible;
    }
  }

  function persistActiveJob() {
    try {
      if (state.activeJobId) {
        localStorage.setItem(
          "avp_cep_active_job_v1",
          JSON.stringify({
            jobId: state.activeJobId,
            sourceIdentity: state.activeSourceIdentity,
            sourceIsAuditionDocument: state.activeSourceIsAuditionDocument,
          })
        );
      } else {
        localStorage.removeItem("avp_cep_active_job_v1");
      }
    } catch (_e) {}
  }

  function isSourceIdentityMatching(expected, current) {
    if (!expected || !current) return true;
    if (expected.filePath && current.filePath && expected.filePath !== current.filePath) {
      return false;
    }
    if (expected.fileSizeBytes && current.fileSizeBytes && expected.fileSizeBytes !== current.fileSizeBytes) {
      return false;
    }
    if (expected.fileModifiedMs && current.fileModifiedMs && expected.fileModifiedMs !== current.fileModifiedMs) {
      return false;
    }
    return true;
  }

  function $(id) {
    return document.getElementById(id);
  }

  function makeNonce() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return "cep_" + Array.prototype.map.call(bytes, function (byte) {
        return byte.toString(16).padStart(2, "0");
      }).join("");
    }
    throw new Error("Secure random generator is unavailable for IPC nonce generation");
  }

  function showNotice(msg, isError) {
    var el = $("workspaceNotice");
    el.hidden = false;
    el.textContent = msg;
    el.className = isError ? "notice error" : "notice";
  }

  function saveDraftLocal() {
    try {
      localStorage.setItem("avp_cep_draft_segments_v1", JSON.stringify(state.segments));
    } catch (_e) {}
  }

  function restoreDraftLocal() {
    try {
      var raw = localStorage.getItem("avp_cep_draft_segments_v1");
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          state.segments = parsed;
          renderSegments();
        }
      }
    } catch (_e) {}
  }

  function pushUndoSnapshot() {
    state.undoStack.push(JSON.stringify(state.segments));
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack = [];
    updateUndoButtons();
  }

  function updateUndoButtons() {
    $("btnUndo").disabled = state.undoStack.length === 0;
    $("btnRedo").disabled = state.redoStack.length === 0;
  }

  function bytesToBase64(bytes) {
    var binary = "";
    for (var i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }

  function makeHandshakeNonce() {
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") {
      throw new Error("Secure random generator is unavailable for Companion IPC v2.");
    }
    var bytes = new Uint8Array(32);
    window.crypto.getRandomValues(bytes);
    var binary = "";
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function openIdentityDatabase() {
    if (!window.indexedDB) return Promise.reject(new Error("IndexedDB is unavailable; persistent Companion identity cannot be initialized."));
    return new Promise(function (resolve, reject) {
      var request;
      try {
        request = window.indexedDB.open("avapardaz-companion-identity-v2", 1);
      } catch (err) {
        reject(err);
        return;
      }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains("identity")) db.createObjectStore("identity");
      };
      request.onerror = function () {
        reject(request.error || new Error("IndexedDB open failed."));
      };
      request.onblocked = function () {
        reject(new Error("IndexedDB open is blocked."));
      };
      request.onsuccess = function () { resolve(request.result); };
    });
  }

  function idbGet(db, key) {
    return new Promise(function (resolve, reject) {
      var tx;
      try { tx = db.transaction("identity", "readonly"); }
      catch (err) { reject(err); return; }
      var request = tx.objectStore("identity").get(key);
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error("IndexedDB read failed.")); };
    });
  }

  function idbPut(db, key, value) {
    return new Promise(function (resolve, reject) {
      var tx;
      try { tx = db.transaction("identity", "readwrite"); }
      catch (err) { reject(err); return; }
      var request = tx.objectStore("identity").put(value, key);
      request.onsuccess = function () { resolve(); };
      request.onerror = function () { reject(request.error || new Error("IndexedDB write failed.")); };
    });
  }

  async function getCryptographicIdentity() {
    if (state.cryptoIdentity) return state.cryptoIdentity;
    if (!window.crypto || !window.crypto.subtle || typeof window.crypto.getRandomValues !== "function") {
      throw new Error("Secure Web Crypto is unavailable; Companion IPC v2 cannot authenticate.");
    }
    var db = await openIdentityDatabase();
    try {
      var pair = await idbGet(db, "ecdsa-p256-pair");
      if (pair && (typeof pair !== "object" || !pair.privateKey || !pair.publicKey)) {
        throw new Error("Stored Companion identity is corrupt or incompatible.");
      }
      if (!pair) {
        pair = await window.crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["sign", "verify"]
        );
        if (pair.privateKey.extractable) {
          throw new Error("Generated Companion private key was unexpectedly extractable.");
        }
        await idbPut(db, "ecdsa-p256-pair", pair);
      } else if (pair.privateKey.extractable) {
        throw new Error("Stored Companion private key is extractable and unsafe.");
      }
      var spki = await window.crypto.subtle.exportKey("spki", pair.publicKey);
      state.cryptoIdentity = { privateKey: pair.privateKey, publicKey: pair.publicKey, spki: new Uint8Array(spki) };
      return state.cryptoIdentity;
    } finally {
      db.close();
    }
  }

  function getAuditionHostVersion() {
    if (state.auditionHostVersion) return Promise.resolve(state.auditionHostVersion);
    if (!window.__adobe_cep__ || typeof window.__adobe_cep__.evalScript !== "function") {
      return Promise.reject(new Error("Adobe Audition host is unavailable; host version could not be verified."));
    }
    return new Promise(function (resolve, reject) {
      window.__adobe_cep__.evalScript("avpGetHostVersion()", function (raw) {
        var hostInfo;
        try {
          hostInfo = JSON.parse(raw);
        } catch (_e) {
          reject(new Error("Adobe Audition returned an invalid host-version response."));
          return;
        }
        if (!hostInfo || !hostInfo.ok || typeof hostInfo.hostVersion !== "string") {
          reject(new Error((hostInfo && hostInfo.message) || "Adobe Audition host version is unavailable."));
          return;
        }
        var versionMatch = hostInfo.hostVersion.trim().match(/^(\d+)\.(\d+)(?:\.\d+)*$/);
        if (!versionMatch) {
          reject(new Error("Adobe Audition reported an unsupported or unrecognized version: " + hostInfo.hostVersion));
          return;
        }
        var major = Number(versionMatch[1]);
        var minor = Number(versionMatch[2]);
        if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) {
          reject(new Error("Adobe Audition reported an unsupported or unrecognized version: " + hostInfo.hostVersion));
          return;
        }
        if (major < 24 || (major === 24 && minor < 0)) {
          reject(new Error("Adobe Audition " + hostInfo.hostVersion + " is unsupported; version 24.0 or later is required."));
          return;
        }
        state.auditionHostVersion = hostInfo.hostVersion;
        resolve(state.auditionHostVersion);
      });
    });
  }

  async function ensureHandshake() {
    if (state.sessionId && state.sessionToken) return;
    var hostVersion = await getAuditionHostVersion();
    var identity = await getCryptographicIdentity();
    var nonce = makeHandshakeNonce();
    var timestampMs = Date.now();
    var fingerprintBytes = await window.crypto.subtle.digest("SHA-256", identity.spki);
    var fingerprint = Array.prototype.map.call(new Uint8Array(fingerprintBytes), function (byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    var fields = [
      "audiocode-companion-handshake-v2",
      "2.0.0",
      "adobe-audition",
      hostVersion,
      "1.0.0",
      "1.0.0",
      "2.0.0",
      "2.0.0",
      "1.0.0",
      nonce,
      timestampMs,
      fingerprint,
    ];
    var message = new TextEncoder().encode(JSON.stringify(fields));
    var signature = new Uint8Array(await window.crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      identity.privateKey,
      message
    ));
    if (signature.length !== 64) {
      throw new Error("Web Crypto returned a signature that is not 64-byte IEEE-P1363 encoding.");
    }
    var resp = await fetch(state.companionUrl + "/handshake", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ipc_protocol_version: "2.0.0",
        host_id: "adobe-audition",
        host_version: hostVersion,
        panel_version: "1.0.0",
        host_adapter_version: "1.0.0",
        expected_contract_version: "2.0.0",
        expected_asr_contract_version: "2.0.0",
        expected_cep_transcript_schema_version: "1.0.0",
        public_key_spki: bytesToBase64(identity.spki),
        signature: bytesToBase64(signature),
        handshake_nonce: nonce,
        timestamp_ms: timestampMs,
      }),
    });
    var data = await resp.json();
    if (!resp.ok || !data.compatible || !data.session_token) {
      throw new Error((data.incompatibility_reasons || []).join("; ") || "Handshake rejected");
    }
    if (data.asr_contract_version !== "2.0.0" || data.cep_transcript_schema_version !== "1.0.0") {
      throw new Error("Companion returned an unsupported ASR or CEP transcript schema version");
    }
    state.sessionId = data.session_id;
    state.sessionToken = data.session_token;
    state.cepTranscriptSchemaVersion = data.cep_transcript_schema_version;
  }

  async function sendIpc(command, payload) {
    await ensureHandshake();
    var resp = await fetch(state.companionUrl + "/ipc", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + state.sessionToken,
      },
      body: JSON.stringify({
        ipc_protocol_version: "2.0.0",
        session_id: state.sessionId,
        nonce: makeNonce(),
        request_id: makeNonce(),
        timestamp_ms: Date.now(),
        expires_at_ms: Date.now() + 60000,
        execution_mode: "audition-cep",
        command: command,
        payload: payload || {},
      }),
    });
    if (resp.status === 401) {
      state.sessionId = null;
      state.sessionToken = null;
      await ensureHandshake();
      return sendIpc(command, payload);
    }
    var data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.message || data.error || "IPC request failed");
    }
    return data;
  }

  async function refreshHealth() {
    var dot = $("engineDot");
    var statusText = $("engineStatusText");
    var select = $("modelSelect");
    try {
      var resp = await fetch(state.companionUrl + "/health");
      var health = await resp.json();
      $("healthJson").textContent = JSON.stringify(health, null, 2);
      var models = (health.runtime && health.runtime.installedModels) || [];
      select.textContent = "";
      models.forEach(function (m) {
        var opt = document.createElement("option");
        opt.value = m.modelId;
        opt.textContent = m.displayName + " (" + m.quantization + ")";
        select.appendChild(opt);
      });
      if (health.runtime && health.runtime.available) {
        dot.className = "brand-dot ok";
        statusText.textContent = "موتور محلی آماده است (" + models.length + " مدل نصب‌شده)";
      } else {
        dot.className = "brand-dot err";
        statusText.textContent = "Companion متصل است اما مدل محلی نصب نشده است";
      }
    } catch (_err) {
      dot.className = "brand-dot err";
      statusText.textContent = "سرویس محلی Companion در دسترس نیست";
      $("healthJson").textContent = "Companion unreachable at " + state.companionUrl;
    }
  }

  function syncAuditionDocument() {
    var infoEl = $("auditionDocInfo");
    if (window.__adobe_cep__ && typeof window.__adobe_cep__.evalScript === "function") {
      window.__adobe_cep__.evalScript("avpGetActiveDocumentInfo()", function (raw) {
        try {
          var parsed = JSON.parse(raw);
          if (!parsed.ok) {
            infoEl.textContent = parsed.message || "سند فعالی یافت نشد.";
            return;
          }
          infoEl.textContent =
            parsed.displayName +
            " | " +
            parsed.sampleRateHz +
            " Hz | " +
            parsed.channelCount +
            "ch | " +
            Number(parsed.durationSec || 0).toFixed(1) +
            "s";
          state.currentAuditionSourceIdentity = {
            displayName: parsed.displayName || "",
            filePath: parsed.filePath || "",
            fileSizeBytes: Number(parsed.fileSizeBytes || 0),
            fileModifiedMs: Number(parsed.fileModifiedMs || 0),
          };
          if (parsed.filePath) {
            $("manualFilePath").value = parsed.filePath;
          }
        } catch (_e) {
          infoEl.textContent = "خطا در خواندن پاسخ ExtendScript از Audition.";
        }
      });
    } else {
      infoEl.textContent = "محیط خارج از Adobe Audition تشخیص داده شد؛ مسیر فایل محلی یا انتخابگر فایل را به کار ببرید.";
    }
  }

  function renderSegments() {
    var list = $("segmentsList");
    var q = ($("searchInput").value || "").trim().toLowerCase();
    list.textContent = "";

    var visible = state.segments.filter(function (s) {
      return !q || (s.text || "").toLowerCase().indexOf(q) !== -1;
    });

    if (visible.length === 0) {
      var p = document.createElement("p");
      p.className = "muted";
      p.textContent = state.segments.length === 0
        ? "هنوز متنی تولید نشده است."
        : "موردی مطابق جستجو یافت نشد.";
      list.appendChild(p);
      return;
    }

    visible.forEach(function (seg) {
      var wrap = document.createElement("div");
      wrap.className = "seg-item";

      var header = document.createElement("div");
      header.className = "seg-header";

      var timeSpan = document.createElement("span");
      timeSpan.dir = "ltr";
      timeSpan.textContent = Number(seg.startSec).toFixed(2) + "s → " + Number(seg.endSec).toFixed(2) + "s";

      var actions = document.createElement("div");
      actions.className = "row";

      var btnSplit = document.createElement("button");
      btnSplit.className = "btn sm secondary";
      btnSplit.textContent = "تقسیم";
      btnSplit.addEventListener("click", function () {
        var idx = state.segments.indexOf(seg);
        if (idx === -1) return;
        var words = (seg.text || "").trim().split(/\s+/);
        if (words.length < 2) return;
        pushUndoSnapshot();
        var mid = Math.floor(words.length / 2);
        var midTime = Number(((seg.startSec + seg.endSec) / 2).toFixed(3));
        var first = Object.assign({}, seg, { endSec: midTime, text: words.slice(0, mid).join(" ") });
        var second = Object.assign({}, seg, {
          id: seg.id + "_b",
          startSec: midTime,
          text: words.slice(mid).join(" "),
        });
        state.segments.splice(idx, 1, first, second);
        saveDraftLocal();
        renderSegments();
      });

      var btnMerge = document.createElement("button");
      btnMerge.className = "btn sm secondary";
      btnMerge.textContent = "ادغام با بعدی";
      btnMerge.addEventListener("click", function () {
        var idx = state.segments.indexOf(seg);
        if (idx === -1 || idx >= state.segments.length - 1) return;
        pushUndoSnapshot();
        var next = state.segments[idx + 1];
        state.segments[idx] = Object.assign({}, seg, {
          endSec: next.endSec,
          text: (seg.text + " " + next.text).trim(),
        });
        state.segments.splice(idx + 1, 1);
        saveDraftLocal();
        renderSegments();
      });

      actions.appendChild(btnSplit);
      actions.appendChild(btnMerge);
      header.appendChild(timeSpan);
      header.appendChild(actions);

      var ta = document.createElement("textarea");
      ta.className = "seg-text";
      ta.dir = "auto";
      ta.value = seg.text || "";
      ta.addEventListener("change", function () {
        pushUndoSnapshot();
        seg.text = ta.value;
        saveDraftLocal();
      });

      wrap.appendChild(header);
      wrap.appendChild(ta);
      list.appendChild(wrap);
    });
  }

  function arrayBufferToBase64(buffer) {
    var bytes = new Uint8Array(buffer);
    var chunkSize = 0x8000;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunkSize) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(parts.join(""));
  }

  function readBlobSliceAsArrayBuffer(blobSlice) {
    if (typeof blobSlice.arrayBuffer === "function") {
      return blobSlice.arrayBuffer();
    }
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(reader.result);
      };
      reader.onerror = function () {
        reject(new Error("Failed to read audio slice"));
      };
      reader.readAsArrayBuffer(blobSlice);
    });
  }

  function parseWavHeaderQuick(arrayBuf) {
    if (!arrayBuf || arrayBuf.byteLength < 44) return null;
    var view = new DataView(arrayBuf);
    var magic =
      String.fromCharCode(view.getUint8(0)) +
      String.fromCharCode(view.getUint8(1)) +
      String.fromCharCode(view.getUint8(2)) +
      String.fromCharCode(view.getUint8(3));
    var wave =
      String.fromCharCode(view.getUint8(8)) +
      String.fromCharCode(view.getUint8(9)) +
      String.fromCharCode(view.getUint8(10)) +
      String.fromCharCode(view.getUint8(11));
    if ((magic !== "RIFF" && magic !== "RF64") || wave !== "WAVE") return null;
    var channels = view.getUint16(22, true);
    var sampleRateHz = view.getUint32(24, true);
    var bitsPerSample = view.getUint16(34, true) || 16;
    if (channels < 1 || channels > 8 || sampleRateHz < 8000 || sampleRateHz > 192000) return null;
    return {
      channels: channels,
      sampleRateHz: sampleRateHz,
      bitsPerSample: bitsPerSample,
    };
  }

  async function streamSelectedFileInBoundedChunks(file) {
    var totalBytes = file.size;
    var totalChunks = Math.max(1, Math.ceil(totalBytes / MAX_CEP_TRANSFER_SLICE_BYTES));
    var headerSliceBuf = await readBlobSliceAsArrayBuffer(file.slice(0, Math.min(256, totalBytes)));
    var wavMeta = parseWavHeaderQuick(headerSliceBuf);

    state.transferCancelled = false;

    if (wavMeta) {
      var bytesPerFrame = Math.max(2, wavMeta.channels * (wavMeta.bitsPerSample / 8));
      var expectedFrames = Math.max(1, Math.floor(Math.max(1, totalBytes - 44) / bytesPerFrame));
      var initRes = await sendIpc("CAPABILITY_EXECUTE", {
        action: "AUDIO_TRANSFER_INIT",
        filename: file.name || "audio.wav",
        format: "wav",
        sampleRateHz: wavMeta.sampleRateHz,
        channels: wavMeta.channels,
        endianness: "little",
        expectedBytes: totalBytes,
        expectedFrames: expectedFrames,
        totalChunks: totalChunks,
      });
      var transferId = initRes.transferId;
      state.activeTransferId = transferId;

      for (var chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        if (state.transferCancelled) {
          await sendIpc("CAPABILITY_EXECUTE", {
            action: "AUDIO_TRANSFER_ABORT",
            transferId: transferId,
          });
          state.activeTransferId = null;
          throw new Error("انتقال صوت توسط کاربر لغو شد.");
        }
        var start = chunkIndex * MAX_CEP_TRANSFER_SLICE_BYTES;
        var end = Math.min(totalBytes, start + MAX_CEP_TRANSFER_SLICE_BYTES);
        var sliceBuf = await readBlobSliceAsArrayBuffer(file.slice(start, end));
        var chunkBase64 = arrayBufferToBase64(sliceBuf);
        await sendIpc("CAPABILITY_EXECUTE", {
          action: "AUDIO_TRANSFER_CHUNK",
          transferId: transferId,
          chunkIndex: chunkIndex,
          chunkBase64: chunkBase64,
        });
        var pct = Math.min(95, Math.max(5, Math.round(((chunkIndex + 1) / totalChunks) * 40)));
        $("progressFill").style.width = pct + "%";
        $("progressLabel").textContent = "انتقال قطعه‌ای صوت (" + (chunkIndex + 1) + "/" + totalChunks + ")...";
      }

      await sendIpc("CAPABILITY_EXECUTE", {
        action: "AUDIO_TRANSFER_FINALIZE",
        transferId: transferId,
      });
      state.activeTransferId = null;
      return { transferId: transferId };
    }

    // Non-WAV containers stream in <= 192 KiB slices via AUDIO_UPLOAD_INIT / AUDIO_UPLOAD_CHUNK
    var upInit = await sendIpc("CAPABILITY_EXECUTE", {
      action: "AUDIO_UPLOAD_INIT",
      filename: file.name || "audio.bin",
    });
    var uploadId = upInit.uploadId;
    for (var idx = 0; idx < totalChunks; idx++) {
      if (state.transferCancelled) {
        await sendIpc("CAPABILITY_EXECUTE", {
          action: "AUDIO_UPLOAD_ABORT",
          uploadId: uploadId,
        });
        throw new Error("انتقال صوت توسط کاربر لغو شد.");
      }
      var s = idx * MAX_CEP_TRANSFER_SLICE_BYTES;
      var e = Math.min(totalBytes, s + MAX_CEP_TRANSFER_SLICE_BYTES);
      var buf = await readBlobSliceAsArrayBuffer(file.slice(s, e));
      await sendIpc("CAPABILITY_EXECUTE", {
        action: "AUDIO_UPLOAD_CHUNK",
        uploadId: uploadId,
        chunkBase64: arrayBufferToBase64(buf),
      });
    }
    return { uploadId: uploadId };
  }

  async function startTranscription() {
    if (state.activeJobId || state.jobLifecycle.startDisabled) {
      showNotice("پردازش قبلی هنوز تعیین تکلیف نشده است. ابتدا اتصال را بازیابی یا آن را لغو کنید.", true);
      return;
    }
    var filePath = $("manualFilePath").value.trim();
    var isAuditionDocumentSource =
      !state.selectedFile &&
      !state.selectedFileBase64 &&
      state.currentAuditionSourceIdentity &&
      state.currentAuditionSourceIdentity.filePath &&
      filePath === state.currentAuditionSourceIdentity.filePath;
    var sourceIdentity = isAuditionDocumentSource
      ? Object.assign({}, state.currentAuditionSourceIdentity, {
          filePath: filePath || state.currentAuditionSourceIdentity.filePath,
        })
      : state.selectedFile
      ? { displayName: state.selectedFileName, fileSizeBytes: state.selectedFile.size }
      : state.selectedFileBase64
      ? { displayName: state.selectedFileName || "audio.wav" }
      : filePath
      ? { filePath: filePath }
      : { displayName: state.selectedFileName || "audio.wav" };
    var payload = {
      modelId: $("modelSelect").value || undefined,
      languageHint: $("languageSelect").value || "auto",
      numThreads: Number($("cpuThreadsInput").value) || 4,
      sourceIdentity: sourceIdentity,
    };

    if (!filePath && !state.selectedFile && !state.selectedFileBase64) {
      showNotice("ابتدا فایل صوتی یا سند فعال Audition را انتخاب کنید.", true);
      return;
    }

    $("btnStartJob").disabled = true;
    $("btnCancelJob").disabled = false;
    if ($("btnRetryJob")) $("btnRetryJob").hidden = true;
    $("progressWrap").hidden = false;
    $("progressFill").style.width = "5%";
    $("progressLabel").textContent = "در حال ارسال به موتور محلی...";

    try {
      if (state.selectedFile) {
        var streamed = await streamSelectedFileInBoundedChunks(state.selectedFile);
        if (streamed.transferId) {
          payload.transferId = streamed.transferId;
        } else if (streamed.uploadId) {
          payload.uploadId = streamed.uploadId;
        }
        payload.filename = state.selectedFileName || "audio.wav";
      } else if (state.selectedFileBase64) {
        payload.audioBase64 = state.selectedFileBase64;
        payload.filename = state.selectedFileName || "audio.wav";
      } else if (filePath) {
        payload.filePath = filePath;
      }

      var res = await sendIpc("JOB_SUBMIT", payload);
      state.activeSourceIdentity = sourceIdentity;
      state.activeSourceIsAuditionDocument = Boolean(isAuditionDocumentSource);
      applyJobLifecycle({ type: "JOB_STARTED", jobId: res.job.jobId });
      showNotice("پردازش محلی با مدل " + res.job.modelId + " آغاز شد.", false);
      pollJobStatus();
    } catch (err) {
      applyJobLifecycle({ type: "JOB_FAILED" });
      showNotice("خطا در شروع رونویسی: " + err.message, true);
    }
  }

  function scheduleReconnectAfterLoss(errMessage) {
    applyJobLifecycle({ type: "POLL_TRANSPORT_ERROR" });
    showNotice(
      "قطع ارتباط با Companion: " +
        (errMessage || "خطای شبکه") +
        ". شناسه پردازش حفظ شد — می‌توانید تلاش مجدد یا لغو کنید.",
      true
    );
    clearTimeout(state.reconnectTimer);
    var attempt = state.jobLifecycle.reconnectAttempts;
    var delay = JobLife.computeBackoffMs(attempt);
    state.reconnectTimer = setTimeout(function () {
      void retryReconnectActiveJob({ automatic: true });
    }, delay);
  }

  function pollJobStatus() {
    if (!state.activeJobId) return;
    clearTimeout(state.pollTimer);
    state.pollTimer = setTimeout(async function () {
      try {
        var res = await sendIpc("JOB_STATUS", { jobId: state.activeJobId });
        var job = res.job;
        $("progressFill").style.width = Math.max(5, job.progressPct || 0) + "%";
        $("progressLabel").textContent = (job.progressPct || 0) + "٪";
        $("elapsedLabel").textContent = ((job.elapsedMs || 0) / 1000).toFixed(1) + " ثانیه";

        if (job.status === "COMPLETED" && job.result) {
          if (job.result.schemaVersion !== state.cepTranscriptSchemaVersion) {
            throw new Error("Unsupported CEP transcript DTO version: " + String(job.result.schemaVersion));
          }
          var expectedSrc = job.sourceIdentity || state.activeSourceIdentity;
          if (
            state.activeSourceIsAuditionDocument &&
            !isSourceIdentityMatching(expectedSrc, state.currentAuditionSourceIdentity)
          ) {
            applyJobLifecycle({ type: "JOB_FAILED" });
            showNotice(
              "SOURCE_CHANGED: سند فعال Adobe Audition در حین پردازش تغییر کرده است؛ نتیجه منقضی‌شده به‌طور خودکار اعمال نشد.",
              true
            );
            return;
          }
          pushUndoSnapshot();
          state.segments = (job.result.segments || []).map(function (s) {
            return {
              id: s.id,
              startSec: s.startSec,
              endSec: s.endSec,
              text: s.text,
              language: s.language,
              timestampGranularity: s.timestampGranularity,
              words: s.words || [],
            };
          });
          saveDraftLocal();
          renderSegments();
          applyJobLifecycle({ type: "JOB_COMPLETED" });
          showNotice(
            "رونویسی کامل شد | RTF=" + job.result.realTimeFactor + " | زبان: " + job.result.dominantLanguage,
            false
          );
          return;
        }
        if (job.status === "CANCELLED" || job.status === "FAILED") {
          applyJobLifecycle({
            type: job.status === "CANCELLED" ? "JOB_CANCELLED" : "JOB_FAILED",
          });
          showNotice(job.errorMessage || "پردازش متوقف شد.", true);
          return;
        }
        applyJobLifecycle({ type: "POLL_OK_RUNNING" });
        pollJobStatus();
      } catch (err) {
        // AUDIT-002: keep job id; do not re-enable Start while job may still be running.
        scheduleReconnectAfterLoss(err && err.message ? err.message : String(err));
      }
    }, 450);
  }

  async function retryReconnectActiveJob(opts) {
    var automatic = opts && opts.automatic === true;
    if (!state.activeJobId) return;
    if (
      state.jobLifecycle.state !== JobLife.JOB_STATES.CONNECTION_LOST &&
      state.jobLifecycle.state !== JobLife.JOB_STATES.RECONNECTING &&
      !automatic
    ) {
      return;
    }
    applyJobLifecycle({ type: "RECONNECT_STARTED" });
    try {
      var res = await sendIpc("JOB_RECONNECT", { jobId: state.activeJobId });
      if (res && res.ok && res.job) {
        state.activeSourceIdentity = res.job.sourceIdentity || state.activeSourceIdentity;
        if (res.job.status === "RUNNING" || res.job.status === "QUEUED") {
          applyJobLifecycle({ type: "RECONNECT_OK", jobId: res.job.jobId });
          $("progressWrap").hidden = false;
          showNotice("اتصال مجدد به پردازش فعال انجام شد.", false);
          pollJobStatus();
          return;
        }
        if (res.job.status === "COMPLETED") {
          applyJobLifecycle({ type: "RECONNECT_OK", jobId: res.job.jobId });
          pollJobStatus();
          return;
        }
        applyJobLifecycle({
          type: res.job.status === "CANCELLED" ? "JOB_CANCELLED" : "JOB_FAILED",
        });
        showNotice(res.job.errorMessage || "پردازش دیگر فعال نیست.", true);
        return;
      }
      applyJobLifecycle({ type: "RECONNECT_FAILED" });
      if (state.jobLifecycle.retryVisible) {
        showNotice("اتصال مجدد ناموفق بود. دوباره تلاش کنید یا پردازش را لغو کنید.", true);
        scheduleReconnectAfterLoss("reconnect rejected");
      } else {
        showNotice("اتصال مجدد پس از چند تلاش ناموفق متوقف شد. می‌توانید رونویسی جدید شروع کنید.", true);
      }
    } catch (err) {
      applyJobLifecycle({ type: "RECONNECT_FAILED" });
      if (state.jobLifecycle.retryVisible) {
        showNotice("اتصال مجدد انجام نشد: " + err.message, true);
        scheduleReconnectAfterLoss(err.message);
      } else {
        showNotice("اتصال مجدد پس از چند تلاش ناموفق متوقف شد: " + err.message, true);
      }
    }
  }

  async function tryReconnectPersistedJob() {
    try {
      var raw = localStorage.getItem("avp_cep_active_job_v1");
      if (!raw) return;
      var saved = JSON.parse(raw);
      if (!saved || !saved.jobId) return;
      state.activeJobId = saved.jobId;
      state.activeSourceIdentity = saved.sourceIdentity || null;
      state.activeSourceIsAuditionDocument = saved.sourceIsAuditionDocument === true;
      applyJobLifecycle({ type: "JOB_STARTED", jobId: saved.jobId });
      applyJobLifecycle({ type: "POLL_TRANSPORT_ERROR" });
      await retryReconnectActiveJob({ automatic: true });
    } catch (err) {
      showNotice("اتصال مجدد به پردازش انجام نشد: " + err.message, true);
    }
  }

  async function cancelActiveJob() {
    state.transferCancelled = true;
    clearTimeout(state.reconnectTimer);
    clearTimeout(state.pollTimer);
    if (state.activeTransferId) {
      try {
        var tid = state.activeTransferId;
        state.activeTransferId = null;
        await sendIpc("CAPABILITY_EXECUTE", {
          action: "AUDIO_TRANSFER_ABORT",
          transferId: tid,
        });
      } catch (_e) {}
    }
    if (!state.activeJobId) {
      applyJobLifecycle({ type: "JOB_CANCELLED" });
      return;
    }
    applyJobLifecycle({ type: "CANCEL_REQUESTED" });
    try {
      await sendIpc("JOB_CANCEL", { jobId: state.activeJobId });
      applyJobLifecycle({ type: "JOB_CANCELLED" });
      showNotice("درخواست لغو پردازش ارسال شد.", false);
    } catch (err) {
      // Keep job id so user can retry cancel / reconnect; Start stays locked.
      applyJobLifecycle({ type: "POLL_TRANSPORT_ERROR" });
      showNotice("خطا در لغو: " + err.message + " — شناسه پردازش حفظ شد.", true);
    }
  }

  async function handleExport(format) {
    if (state.segments.length === 0) {
      $("exportPreview").textContent = "متنی برای خروجی وجود ندارد.";
      return;
    }
    try {
      var res = await sendIpc("CAPABILITY_EXECUTE", {
        action: "EXPORT_TRANSCRIPT",
        format: format,
        segments: state.segments,
        timelineOffsetSec: Number($("timelineOffsetInput").value) || 0,
      });
      var content = res.exported.content;
      $("exportPreview").textContent = content;

      var blob = new Blob([content], { type: res.exported.mimeType });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "avapardaz-transcript." + res.exported.fileExtension;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      $("exportPreview").textContent = "خطا در خروجی: " + err.message;
    }
  }

  function activateCepTab(tabBtn) {
    if (!tabBtn) return;
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));
    tabs.forEach(function (b) {
      var selected = b === tabBtn;
      b.classList.toggle("active", selected);
      b.setAttribute("aria-selected", selected ? "true" : "false");
      b.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll(".panel").forEach(function (p) {
      var isActive = p.id === "tab-" + tabBtn.dataset.tab;
      p.classList.toggle("active", isActive);
      if (isActive) {
        p.removeAttribute("hidden");
      } else {
        p.setAttribute("hidden", "hidden");
      }
    });
  }

  function wireUi() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));
    tabs.forEach(function (btn) {
      btn.addEventListener("click", function () {
        activateCepTab(btn);
      });
      btn.addEventListener("keydown", function (ev) {
        var key = ev.key;
        if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "Home" && key !== "End") {
          return;
        }
        ev.preventDefault();
        var idx = tabs.indexOf(btn);
        if (idx < 0) return;
        var nextIdx = idx;
        // RTL tablist: ArrowRight moves to previous visual sibling.
        if (key === "ArrowRight") nextIdx = idx - 1;
        if (key === "ArrowLeft") nextIdx = idx + 1;
        if (key === "Home") nextIdx = 0;
        if (key === "End") nextIdx = tabs.length - 1;
        if (nextIdx < 0) nextIdx = tabs.length - 1;
        if (nextIdx >= tabs.length) nextIdx = 0;
        activateCepTab(tabs[nextIdx]);
        tabs[nextIdx].focus();
      });
    });

    $("btnSyncAudition").addEventListener("click", syncAuditionDocument);
    $("btnStartJob").addEventListener("click", startTranscription);
    $("btnCancelJob").addEventListener("click", cancelActiveJob);
    if ($("btnRetryJob")) {
      $("btnRetryJob").addEventListener("click", function () {
        void retryReconnectActiveJob({ automatic: false });
      });
    }
    $("searchInput").addEventListener("input", renderSegments);

    $("localFileInput").addEventListener("change", function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      state.selectedFile = file;
      state.selectedFileBase64 = null;
      state.selectedFileName = file.name;
      $("manualFilePath").value = "";
      $("auditionDocInfo").textContent =
        file.name + " (" + (file.size / 1024 / 1024).toFixed(2) + " MB — آماده انتقال قطعه‌ای)";
    });
    $("manualFilePath").addEventListener("input", function () {
      if (!this.value.trim() || !state.selectedFile) return;
      state.selectedFile = null;
      state.selectedFileName = "";
      $("localFileInput").value = "";
    });

    $("btnUndo").addEventListener("click", function () {
      if (state.undoStack.length === 0) return;
      state.redoStack.push(JSON.stringify(state.segments));
      state.segments = JSON.parse(state.undoStack.pop());
      updateUndoButtons();
      saveDraftLocal();
      renderSegments();
    });

    $("btnRedo").addEventListener("click", function () {
      if (state.redoStack.length === 0) return;
      state.undoStack.push(JSON.stringify(state.segments));
      state.segments = JSON.parse(state.redoStack.pop());
      updateUndoButtons();
      saveDraftLocal();
      renderSegments();
    });

    $("btnReplaceAll").addEventListener("click", function () {
      var findStr = $("searchInput").value;
      var repStr = $("replaceInput").value;
      if (!findStr) return;
      pushUndoSnapshot();
      state.segments.forEach(function (s) {
        s.text = (s.text || "").split(findStr).join(repStr);
      });
      saveDraftLocal();
      renderSegments();
    });

    $("btnCopyAll").addEventListener("click", function () {
      var full = state.segments.map(function (s) { return s.text; }).join("\n");
      if (navigator.clipboard) navigator.clipboard.writeText(full).catch(function () {});
    });

    document.querySelectorAll("[data-export]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        handleExport(btn.dataset.export);
      });
    });

    $("btnReconnect").addEventListener("click", function () {
      state.companionUrl = $("companionUrlInput").value.trim().replace(/\/+$/, "");
      state.sessionId = null;
      state.sessionToken = null;
      refreshHealth();
    });

    $("btnUnloadModel").addEventListener("click", async function () {
      try {
        await sendIpc("CAPABILITY_EXECUTE", { action: "MODEL_UNLOAD" });
        refreshHealth();
      } catch (_e) {}
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    wireUi();
    restoreDraftLocal();
    refreshHealth().then(tryReconnectPersistedJob);
  });
})();
