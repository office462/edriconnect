import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
// Post-lecture details fix: skip FP-Details confirm loop for post_lecture — 2026-06-04

Deno.serve(async (req) => {
  try {
    const url = new URL(req.url);
    const secretParam = url.searchParams.get('secret') || '';
    const expectedSecret = Deno.env.get('GREEN_API_WEBHOOK_SECRET') || '';
    if (expectedSecret && secretParam !== expectedSecret) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await req.json();
    const expectedInstanceId = Deno.env.get('GREEN_API_INSTANCE_ID');
    const incomingInstanceId = String(body.instanceData?.idInstance || '');
    if (incomingInstanceId !== expectedInstanceId) {
      return Response.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (body.typeWebhook === 'stateInstanceChanged') {
      const _state = String(body.stateInstance || '');
      if (_state === 'notAuthorized' || _state === 'blocked') {
        await new Promise(r => setTimeout(r, 30000));
        let _nowState = _state;
        try {
          const _sr = await fetch(`https://7103.api.greenapi.com/waInstance${Deno.env.get('GREEN_API_INSTANCE_ID')}/getStateInstance/${Deno.env.get('GREEN_API_TOKEN')}`);
          const _sj = await _sr.json();
          if (_sj?.stateInstance) _nowState = _sj.stateInstance;
        } catch (_) {}
        if (_nowState === 'authorized') return Response.json({ ok: true, state: _nowState, recovered: true });
        const _sb = createClientFromRequest(req);
        const _admins = (await _sb.asServiceRole.entities.User.list()).filter(u => u.role === 'admin' && u.email);
        for (const _a of _admins) {
          await _sb.asServiceRole.integrations.Core.SendEmail({ to: _a.email, category: 'transactional', subject: '⚠️ חיבור הוואטסאפ של הבוט נותק', body: `מצב המופע ב-Green API השתנה ל: ${_state}.\nהבוט לא שולח ולא מקבל הודעות עד לחיבור מחדש (סריקת QR באתר Green API).` }).catch(() => {});
        }
      }
      return Response.json({ ok: true, state: _state });
    }
    if (body.typeWebhook !== 'incomingMessageReceived') {
      // Human-takeover detection: when Dr. Liat replies MANUALLY from her phone,
      // Green API sends 'outgoingMessageReceived' — pause the bot for that recipient
      // so it stops auto-replying. The bot's own API sends ('outgoingAPIMessageReceived')
      // are ignored, so it never pauses itself. Resume is manual only (dashboard/agent).
      try {
        if (body.typeWebhook === 'outgoingMessageReceived') {
          const _chatId = body.senderData?.chatId || '';
          const _rawPhone = _chatId.replace('@c.us', '');
          const _md = body.messageData || {};
          const _outText = String(_md.textMessageData?.textMessage || _md.extendedTextMessageData?.text || '');
          if (_rawPhone && !_chatId.includes('@g.us')) {
            const _b44 = createClientFromRequest(req);
            // Automated WhatsApp Business greeting/away messages must NOT pause the bot —
            // they are sent by WhatsApp, not a human takeover. Match against configurable phrases.
            let _ignorePhrases = ['הגעת למשרדה'];
            try {
              const _ps = await _b44.asServiceRole.entities.SystemSetting.filter({ key: 'bot_pause_ignore_phrases' });
              if (_ps.length > 0 && _ps[0].value) {
                _ignorePhrases = _ps[0].value.split('\n').map(s => s.trim()).filter(Boolean);
              }
            } catch (_) {}
            const _isAutoReply = _ignorePhrases.some(p => p && _outText.includes(p));
            if (!_isAutoReply) {
              const _digits = _rawPhone.replace(/[\s\-\+]/g, '');
              const _variants = new Set([_digits]);
              if (_digits.startsWith('972')) { _variants.add('0' + _digits.substring(3)); _variants.add('+' + _digits); }
              else if (_digits.startsWith('0')) { _variants.add('972' + _digits.substring(1)); _variants.add('+972' + _digits.substring(1)); }
              let _existing = [];
              for (const _v of _variants) {
                const _f = await _b44.asServiceRole.entities.WhatsAppBotControl.filter({ phone: _v });
                if (_f.length > 0) _existing = _existing.concat(_f);
              }
              const _managed = _existing.some(r => r.mode === 'active_managed');
              // Auto-pauses expire 24h after Liat's last manual message; human pauses never expire.
              const _humanPaused = _existing.some(r => r.mode === 'paused' && r.set_by !== 'auto');
              const _autoRec = _existing.find(r => r.mode === 'paused' && r.set_by === 'auto');
              const _autoActive = !!_autoRec && (Date.now() - new Date(_autoRec.updated_date).getTime()) < 24 * 60 * 60 * 1000;
              if (_autoRec) {
                await _b44.asServiceRole.entities.WhatsAppBotControl.update(_autoRec.id, { note: _outText.substring(0, 80) });
              }
              if (!_managed && !_humanPaused && !_autoActive) {
                if (!_autoRec) await _b44.asServiceRole.entities.WhatsAppBotControl.create({ phone: _digits, mode: 'paused', set_by: 'auto', note: _outText.substring(0, 80) });
                // Notify Liat (admin) so she can resume from WhatsApp with a simple "כן".
                try {
                  const _adminS = await _b44.asServiceRole.entities.SystemSetting.filter({ key: 'admin_whatsapp_phone' });
                  const _adminPhone = _adminS.length > 0 ? _adminS[0].value : '';
                  const _iid = Deno.env.get('GREEN_API_INSTANCE_ID');
                  const _tok = Deno.env.get('GREEN_API_TOKEN');
                  const _localX = _digits.startsWith('972') ? '0' + _digits.substring(3) : _digits;
                  if (_adminPhone && _iid && _tok) {
                    const _notif = `🔔 ענית ידנית למספר ${_localX} — הבוט הושהה אוטומטית ל-24 שעות ולא יענה לו, כדי לא לדרוס אותך (כל הודעה ידנית נוספת מאריכה ב-24 שעות).\n\nאם תסיימי קודם לטפל בו והבוט יכול להמשיך — השיבי *כן* ואחזיר אותו.`;
                    await fetch(`https://7103.api.greenapi.com/waInstance${_iid}/sendMessage/${_tok}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId: `${_adminPhone}@c.us`, message: _notif }) });
                    const _pend = await _b44.asServiceRole.entities.SystemSetting.filter({ key: 'bot_pause_pending_resume' });
                    if (_pend.length > 0) await _b44.asServiceRole.entities.SystemSetting.update(_pend[0].id, { value: _digits });
                    else await _b44.asServiceRole.entities.SystemSetting.create({ category: 'flow', key: 'bot_pause_pending_resume', value: _digits, value_type: 'text', label: 'מספר ממתין להחזרת בוט (השב כן)' });
                  }
                } catch (_) {}
              }
            }
          }
        }
      } catch (_) {}
      return Response.json({ ok: true, skipped: true });
    }
    const messageData = body.messageData;
    const senderInfo = body.senderData;
    const chatId = senderInfo?.chatId || '';
    if (chatId.endsWith('@g.us') || chatId.includes('@g.us')) {
      return Response.json({ ok: true, skipped: true, reason: 'group_message' });
    }
    const phone = chatId.replace('@c.us', '');
    const idMessage = body.idMessage || '';
    let text = '';
    if (messageData?.typeMessage === 'textMessage') {
      text = messageData.textMessageData?.textMessage || '';
    } else if (messageData?.typeMessage === 'extendedTextMessage') {
      text = messageData.extendedTextMessageData?.text || '';
    } else {
      return Response.json({ ok: true, skipped: true, reason: 'non-text' });
    }
    if (!text || !phone) {
      return Response.json({ ok: true, skipped: true });
    }
    console.log(`Incoming WhatsApp from ${phone}: "${text}"`);
    const base44 = createClientFromRequest(req);
    const instanceId = Deno.env.get('GREEN_API_INSTANCE_ID');
    const token = Deno.env.get('GREEN_API_TOKEN');
    const localPhone = phone.startsWith('972') ? '0' + phone.substring(3) : phone;

    // Admin (Liat) WhatsApp control: a plain "כן"/"לא" reply resumes/keeps the last auto-paused number.
    try {
      const _pendS0 = await base44.asServiceRole.entities.SystemSetting.filter({ key: 'bot_pause_pending_resume' });
      const _pendNum = _pendS0.length > 0 ? (_pendS0[0].value || '') : '';
      if (_pendNum) {
        const _adminS0 = await base44.asServiceRole.entities.SystemSetting.filter({ key: 'admin_whatsapp_phone' });
        const _adminNum = (_adminS0.length > 0 ? _adminS0[0].value : '').replace(/[\s\-\+]/g, '');
        let _fromNorm = phone.replace(/[\s\-\+]/g, '');
        if (_fromNorm.startsWith('0')) _fromNorm = '972' + _fromNorm.substring(1);
        if (_adminNum && _fromNorm === _adminNum) {
          const _tt = text.trim();
          const _instId = Deno.env.get('GREEN_API_INSTANCE_ID');
          const _tokn = Deno.env.get('GREEN_API_TOKEN');
          const _replyAdmin = async (m) => { await fetch(`https://7103.api.greenapi.com/waInstance${_instId}/sendMessage/${_tokn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: m }) }); };
          const _localP = _pendNum.startsWith('972') ? '0' + _pendNum.substring(3) : _pendNum;
          if (/^(כן|כן!|כן\.|אישור|החזר|נכון|yes)$/i.test(_tt)) {
            const _vv = new Set([_pendNum]);
            if (_pendNum.startsWith('972')) { _vv.add('0' + _pendNum.substring(3)); _vv.add('+' + _pendNum); }
            for (const _v of _vv) { const _ff = await base44.asServiceRole.entities.WhatsAppBotControl.filter({ phone: _v }); for (const _r of _ff) await base44.asServiceRole.entities.WhatsAppBotControl.delete(_r.id); }
            await _replyAdmin(`✅ הבוט הוחזר לפעולה למספר ${_localP}.`);
            await base44.asServiceRole.entities.SystemSetting.update(_pendS0[0].id, { value: '' });
            if (idMessage) await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage, phone, direction: 'incoming', text: text.substring(0, 500), status: 'skipped', chat_id: chatId });
            return Response.json({ ok: true, admin_resume: true });
          } else if (/^(לא|לא\.|no)$/i.test(_tt)) {
            await _replyAdmin('בסדר, הבוט נשאר מושהה. אפשר להחזיר בכל רגע מהדשבורד.');
            await base44.asServiceRole.entities.SystemSetting.update(_pendS0[0].id, { value: '' });
            if (idMessage) await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage, phone, direction: 'incoming', text: text.substring(0, 500), status: 'skipped', chat_id: chatId });
            return Response.json({ ok: true, admin_resume: false });
          }
        }
      }
    } catch (_) {}

    const [botEnabledSettings, cachedConvSetting, blockList, idempotencyCheck] = await Promise.all([
      base44.asServiceRole.entities.SystemSetting.filter({ key: 'whatsapp_bot_enabled' }),
      base44.asServiceRole.entities.SystemSetting.filter({ key: 'phone_conv_' + phone }),
      base44.asServiceRole.entities.WhatsAppBlockList.list(),
      idMessage ? base44.asServiceRole.entities.WhatsAppMessageLog.filter({ id_message: idMessage }) : Promise.resolve([]),
    ]);

    const blockedPhones = blockList.map(b => b.phone.replace(/[\s\-\+]/g, ''));
    if (blockedPhones.includes(phone) || blockedPhones.includes(localPhone)) {
      if (idMessage) {
        await base44.asServiceRole.entities.WhatsAppMessageLog.create({
          id_message: idMessage, phone, direction: 'incoming',
          text: text.substring(0, 500), status: 'skipped', chat_id: chatId,
        });
      }
      return Response.json({ ok: true, skipped: true, reason: 'blocked' });
    }
    if (idMessage && idempotencyCheck.length > 0) {
      return Response.json({ ok: true, skipped: true, reason: 'duplicate' });
    }
    // Human-takeover pause: if this number is marked 'paused' in WhatsAppBotControl,
    // the bot stays completely silent (no reply, no holding message). Resume is manual only.
    try {
      const _digitsP = phone.replace(/[\s\-\+]/g, '');
      const _variantsP = new Set([_digitsP, localPhone]);
      if (_digitsP.startsWith('972')) { _variantsP.add('0' + _digitsP.substring(3)); _variantsP.add('+' + _digitsP); }
      else if (_digitsP.startsWith('0')) { _variantsP.add('972' + _digitsP.substring(1)); _variantsP.add('+972' + _digitsP.substring(1)); }
      let _ctrl = [];
      for (const _v of _variantsP) {
        const _f = await base44.asServiceRole.entities.WhatsAppBotControl.filter({ phone: _v });
        if (_f.length > 0) _ctrl = _ctrl.concat(_f);
      }
      if (_ctrl.some(r => r.mode === 'paused' && (r.set_by !== 'auto' || (Date.now() - new Date(r.updated_date).getTime()) < 24 * 60 * 60 * 1000))) {
        if (idMessage) {
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({
            id_message: idMessage, phone, direction: 'incoming',
            text: text.substring(0, 500), status: 'skipped', chat_id: chatId,
          });
        }
        return Response.json({ ok: true, skipped: true, reason: 'bot_paused' });
      }
    } catch (_) {}
    const botEnabled = botEnabledSettings.length > 0 && botEnabledSettings[0].value === 'true';
    if (!botEnabled) {
      const testPhoneSettings = await base44.asServiceRole.entities.SystemSetting.filter({ key: 'whatsapp_test_phones' });
      const testPhonesStr = testPhoneSettings.length > 0 ? testPhoneSettings[0].value : '';
      const testPhones = testPhonesStr.split(',').map(p => p.trim().replace(/[\s\-\+]/g, '')).filter(Boolean);
      const normalizedTestPhones = testPhones.map(p => p.startsWith('0') ? '972' + p.substring(1) : p);
      if (!normalizedTestPhones.includes(phone)) {
        return Response.json({ ok: true, skipped: true, reason: 'bot_disabled' });
      }
    }

    const RATE_LIMIT_PER_HOUR = 25;
    const phoneLogsPromise = base44.asServiceRole.entities.WhatsAppMessageLog.filter({ phone }, '-created_date', 60);
    const recentOutgoing = (await phoneLogsPromise).filter(l =>
      l.direction === 'outgoing' &&
      (Date.now() - new Date(l.created_date).getTime()) < 60 * 60 * 1000
    );
    let isTestPhoneRL = false;
    try {
      const _rlTestSettings = await base44.asServiceRole.entities.SystemSetting.filter({ key: 'whatsapp_test_phones' });
      const _rlTestPhones = (_rlTestSettings.length > 0 ? _rlTestSettings[0].value : '').split(',').map(p => p.trim().replace(/[\s\-\+]/g, '')).filter(Boolean).map(p => p.startsWith('0') ? '972' + p.substring(1) : p);
      isTestPhoneRL = _rlTestPhones.includes(phone);
    } catch (_) {}
    if (!isTestPhoneRL && recentOutgoing.length >= RATE_LIMIT_PER_HOUR) {
      await base44.asServiceRole.entities.WhatsAppMessageLog.create({
        id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming',
        text: text.substring(0, 500), status: 'skipped', chat_id: chatId,
      });
      return Response.json({ ok: true, skipped: true, reason: 'rate_limited' });
    }

    fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendTyping/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, typingTime: 15000 }) }).catch(() => {});

    // Normalize phone to all common variants so a saved Contact is found regardless of stored format
    // (05XXXXXXXX / 972XXXXXXXXX / +972XXXXXXXXX / with spaces or dashes).
    const digitsOnly = phone.replace(/[\s\-\+]/g, '');
    const phoneVariants = new Set();
    phoneVariants.add(digitsOnly);
    if (digitsOnly.startsWith('972')) {
      phoneVariants.add('0' + digitsOnly.substring(3));       // 972... -> 05...
      phoneVariants.add('+' + digitsOnly);                    // -> +972...
    } else if (digitsOnly.startsWith('0')) {
      phoneVariants.add('972' + digitsOnly.substring(1));     // 05... -> 972...
      phoneVariants.add('+972' + digitsOnly.substring(1));    // -> +972...
    }
    let contacts = [];
    for (const variant of phoneVariants) {
      const found = await base44.asServiceRole.entities.Contact.filter({ phone: variant });
      if (found.length > 0) contacts = contacts.concat(found);
    }
    // De-duplicate by id (a contact could match more than one variant query)
    if (contacts.length > 1) {
      const seen = new Set();
      contacts = contacts.filter(c => (seen.has(c.id) ? false : seen.add(c.id)));
    }
    if (contacts.length > 1) {
      contacts.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
      deduplicateContact(base44, phone).catch(() => {});
    }
    let contact = contacts.length > 0 ? contacts[0] : null;
    if (contact && (!contact.full_name || !contact.phone || !contact.email)) {
      contact = null;
    }

    let serviceRequest = null;
    if (contact) {
      const allRequests = await base44.asServiceRole.entities.ServiceRequest.filter({ contact_id: contact.id });
      if (allRequests.length > 0) {
        allRequests.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
        serviceRequest = allRequests[0];
      }
    }

    if (serviceRequest && (serviceRequest.status === 'whatsapp_message_to_check' || serviceRequest.status === 'pending_human')) {
      await base44.asServiceRole.entities.WhatsAppMessageLog.create({
        id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming',
        text: text.substring(0, 500), status: 'skipped', chat_id: chatId,
      });
      let replyText = 'הפנייה שלך נמצאת בטיפול הצוות 🙏 ברגע שנאשר — נמשיך אוטומטית. אין צורך לשלוח הודעות נוספות.';
      try {
        const pendingContent = await base44.asServiceRole.entities.BotContent.filter({ key: 'pending_admin_check_reply' });
        if (pendingContent.length > 0 && pendingContent[0].content) replyText = pendingContent[0].content;
      } catch (e) {}
      const sendUrl = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      await fetch(sendUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: replyText }) });
      await base44.asServiceRole.entities.WhatsAppMessageLog.create({
        id_message: `out_${Date.now()}_blocked`, phone, direction: 'outgoing',
        text: replyText.substring(0, 500), status: 'replied', chat_id: chatId,
      });
      return Response.json({ ok: true, blocked: true, reason: 'pending_admin_check' });
    }

    try {
      const existingLogs = await phoneLogsPromise;
      const isFirstMessage = existingLogs.length === 0;
      if (!isFirstMessage) {
        fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendTyping/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, typingTime: 15000 }) }).catch(() => {});
      }
    } catch (typErr) {}

    const agentName = 'dr_adri_bot';
    let conversationId = null;
    let conversation;
    if (serviceRequest?.conversation_id) conversationId = serviceRequest.conversation_id;
    if (!conversationId && cachedConvSetting?.length > 0 && cachedConvSetting[0].value) {
      conversationId = cachedConvSetting[0].value;
    }
    if (!conversationId) {
      const recentLogs = await phoneLogsPromise;
      const withConv = recentLogs.filter(l => l.conversation_id);
      if (withConv.length > 0) {
        withConv.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
        conversationId = withConv[0].conversation_id;
        if (!cachedConvSetting?.length) {
          base44.asServiceRole.entities.SystemSetting.create({ key: 'phone_conv_' + phone, value: conversationId, category: 'whatsapp' }).catch(() => {});
        }
      }
    }
    if (!serviceRequest && conversationId) {
      try {
        const _srByConv = await base44.asServiceRole.entities.ServiceRequest.filter({ conversation_id: conversationId });
        if (_srByConv.length > 0) serviceRequest = _srByConv[_srByConv.length - 1];
      } catch (_srFbErr) {}
    }
    if (conversationId) {
      try {
        conversation = await base44.asServiceRole.agents.getConversation(conversationId);
      } catch (e) {
        conversationId = null;
        if (serviceRequest) {
          try { await base44.asServiceRole.entities.ServiceRequest.update(serviceRequest.id, { conversation_id: '' }); } catch (_) {}
        }
      }
    }
    if (!conversationId) {
      try {
        conversation = await base44.asServiceRole.agents.createConversation({
          agent_name: agentName,
          metadata: { name: contact?.full_name || phone, phone, source: 'whatsapp' },
        });
        conversationId = conversation.id;
        base44.asServiceRole.entities.SystemSetting.create({ key: 'phone_conv_' + phone, value: conversationId, category: 'whatsapp' }).catch(() => {});
      } catch (createErr) {
        return Response.json({ error: 'Failed to create conversation' }, { status: 500 });
      }
      if (serviceRequest) {
        await base44.asServiceRole.entities.ServiceRequest.update(serviceRequest.id, { conversation_id: conversationId });
      }
    }
    if (serviceRequest && serviceRequest.conversation_id !== conversationId) {
      await base44.asServiceRole.entities.ServiceRequest.update(serviceRequest.id, { conversation_id: conversationId });
    }

    const msgCountBefore = (conversation.messages || []).length;
    fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendTyping/${token}`, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ chatId, typingTime: 15000 }) }).catch(() => {});

    // ===== FAST PATH: FP-PL-QR — fixed QR message → send lecture-choice menu =====
    {
      const _plqNorm = text.trim().replace(/[״"']/g, '');
      const _plqMatch = /אשמח לקבל את הסיכום של ההרצאה/i.test(_plqNorm);
      if (_plqMatch) {
        console.log(`FAST_PATH: FP-PL-QR detected fixed post_lecture QR message`);
        try {
          const _plqMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
          let _plqSr = (serviceRequest && serviceRequest.service_type === 'post_lecture') ? serviceRequest : null;
          if (!_plqSr) {
            _plqSr = await base44.asServiceRole.entities.ServiceRequest.create({
              contact_id: contact?.id || 'pending', contact_name: contact?.full_name || '',
              contact_phone: localPhone || phone, service_type: 'post_lecture',
              status: 'new_lead', conversation_id: conversationId,
            });
          }
          // Dedicated per-lecture QR: if the fixed message also names a specific lecture, skip the menu and send that PDF directly.
          const _plqDirectNames = ['אריכות ימים', 'מניעת שחיקה', 'תזונה מונעת מחלות', 'אנטומיה של אושר', 'בריאות בהתאמה נשית גיל המעבר', 'בינה מלאכותית בבריאות', 'שחרור המוח הנעול', 'הגנטיקה של האוטיזם', 'כשהמוח והסטיילינג תרפי נפגשים'];
          const _plqDirectName = _plqDirectNames.find(n => _plqNorm.includes(n));
          if (_plqDirectName) {
            const _plqFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`;
            const _plqAllPdfs = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'pdf' });
            const _plqPdf = _plqAllPdfs.find(p => p.sub_type === _plqDirectName);
            if (_plqPdf && _plqPdf.url) {
              const _plqBlog = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'external_link', sub_type: 'blog' });
              const _plqBlogUrl = _plqBlog.length > 0 ? _plqBlog[0].url : '';
              const _plqPdfBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_pdf_sent' });
              const _plqPdfMsg = _plqPdfBc.length > 0 ? _plqPdfBc[0].content.replace('{שם_הרצאה}', _plqPdf.sub_type).replace('{קישור_בלוג}', _plqBlogUrl) : `הנה הסיכום של ההרצאה ${_plqPdf.sub_type} 🌸`;
              await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqPdfMsg }) });
              await new Promise(r => setTimeout(r, 1500));
              const _plqIsDirect = /\.pdf(\?.*)?$/i.test(_plqPdf.url);
              if (_plqIsDirect) {
                await fetch(_plqFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _plqPdf.url, fileName: `סיכום הרצאה - ${_plqPdf.sub_type}.pdf`, caption: '' }) });
              } else {
                await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqPdf.url }) });
              }
              const _plqMailBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_mailing_list' });
              if (_plqMailBc.length > 0) {
                await new Promise(r => setTimeout(r, 2000));
                await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqMailBc[0].content }) });
              }
              await updateSrWithTimeline(base44, _plqSr, { sub_type: _plqPdf.sub_type, current_step: 'awaiting_post_lecture_details' }, 'נשלח סיכום הרצאה (QR ייעודי) — ' + _plqPdf.sub_type);
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plq_direct`, phone, direction: 'outgoing', text: `[fast_path_pl_qr_direct_pdf] ${_plqPdf.sub_type}`, status: 'replied', chat_id: chatId, conversation_id: conversationId });
              try {
                await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text });
                await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _plqPdfMsg });
              } catch (_) {}
              return Response.json({ ok: true, fast_path: 'pl_qr_direct_pdf_sent', lecture: _plqPdf.sub_type });
            }
          }
          const _plqBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_choose_lecture' });
          const _plqMsg = _plqBc.length > 0 ? _plqBc[0].content : '🌿 בחר/י את ההרצאה הרלוונטית:\n1. אריכות ימים\n2. מניעת שחיקה\n3. תזונה מונעת מחלות\n4. אנטומיה של אושר';
          await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqMsg }) });
          await updateSrWithTimeline(base44, _plqSr, { current_step: 'awaiting_post_lecture_lecture_choice' }, 'נשלח תפריט בחירת הרצאה (QR קבוע)');
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plq`, phone, direction: 'outgoing', text: '[fast_path_pl_qr_choice_menu]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
          try {
            await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text });
            await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _plqMsg });
          } catch (_) {}
          return Response.json({ ok: true, fast_path: 'pl_qr_choice_menu' });
        } catch (plqErr) { console.warn(`FP-PL-QR error: ${plqErr.message}`); }
      }
    }

    // ===== FAST PATH: FP-PL-Choice — lecture choice (1-4 or name) → send matching PDF =====
    {
      let _plcSr = (serviceRequest && serviceRequest.service_type === 'post_lecture' && serviceRequest.current_step === 'awaiting_post_lecture_lecture_choice') ? serviceRequest : null;
      if (!_plcSr && conversationId) {
        try {
          const _plcByConv = await base44.asServiceRole.entities.ServiceRequest.filter({ conversation_id: conversationId, service_type: 'post_lecture' });
          if (_plcByConv.length > 0) {
            _plcByConv.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
            if (_plcByConv[0].current_step === 'awaiting_post_lecture_lecture_choice') _plcSr = _plcByConv[0];
          }
        } catch (_) {}
      }
      if (_plcSr) {
        // Match by lecture NAME only — no letters/numbers (prevents collision with the main service menu).
        const _plcNames = ['אריכות ימים', 'מניעת שחיקה', 'תזונה מונעת מחלות', 'אנטומיה של אושר', 'בריאות בהתאמה נשית גיל המעבר', 'בינה מלאכותית בבריאות', 'שחרור המוח הנעול', 'הגנטיקה של האוטיזם', 'כשהמוח והסטיילינג תרפי נפגשים'];
        const _plcNorm = text.trim().replace(/[*"'״.]/g, '').replace(/\s+/g, ' ').trim();
        const _plcLower = _plcNorm.toLowerCase();
        let _plcLectureName = _plcNames.find(n => n.toLowerCase() === _plcLower)
          || _plcNames.find(n => _plcLower.length >= 3 && (_plcLower.includes(n.toLowerCase()) || n.toLowerCase().includes(_plcLower)));
        if (_plcLectureName) {
          console.log(`FAST_PATH: FP-PL-Choice → "${_plcLectureName}"`);
          try {
            const _plqMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
            const _plqFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`;
            const _plqAllPdfs = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'pdf' });
            const _plqNameLower = _plcLectureName.toLowerCase();
            let _plqPdf = _plqAllPdfs.find(p => p.sub_type && p.sub_type.toLowerCase() === _plqNameLower);
            if (!_plqPdf) _plqPdf = _plqAllPdfs.find(p => p.sub_type && (_plqNameLower.includes(p.sub_type.toLowerCase()) || p.sub_type.toLowerCase().includes(_plqNameLower)));
            if (_plqPdf && _plqPdf.url) {
              const _plqBlog = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'external_link', sub_type: 'blog' });
              const _plqBlogUrl = _plqBlog.length > 0 ? _plqBlog[0].url : '';
              const _plqBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_pdf_sent' });
              const _plqMsg = _plqBc.length > 0
                ? _plqBc[0].content.replace('{שם_הרצאה}', _plqPdf.sub_type).replace('{קישור_בלוג}', _plqBlogUrl)
                : `הנה הסיכום של ההרצאה ${_plqPdf.sub_type} 🌸`;
              await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqMsg }) });
              await new Promise(r => setTimeout(r, 1500));
              const _plqIsDirect = /\.pdf(\?.*)?$/i.test(_plqPdf.url);
              if (_plqIsDirect) {
                await fetch(_plqFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _plqPdf.url, fileName: `סיכום הרצאה - ${_plqPdf.sub_type}.pdf`, caption: '' }) });
              } else {
                await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqPdf.url }) });
              }
              const _plqMailBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_mailing_list' });
              if (_plqMailBc.length > 0) {
                await new Promise(r => setTimeout(r, 2000));
                await fetch(_plqMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plqMailBc[0].content }) });
              }
              await updateSrWithTimeline(base44, _plcSr, { sub_type: _plqPdf.sub_type, current_step: 'awaiting_post_lecture_details' }, 'נשלח סיכום הרצאה (בחירה) — ' + _plqPdf.sub_type);
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plc`, phone, direction: 'outgoing', text: `[fast_path_pl_choice_pdf_sent] ${_plqPdf.sub_type}`, status: 'replied', chat_id: chatId, conversation_id: conversationId });
              try {
                await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text });
                await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _plqMsg });
                if (_plqMailBc.length > 0) await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _plqMailBc[0].content });
              } catch (_) {}
              return Response.json({ ok: true, fast_path: 'pl_choice_pdf_sent', lecture: _plqPdf.sub_type });
            }
          } catch (plcErr) { console.warn(`FP-PL-Choice error: ${plcErr.message}`); }
        }
      }
    }

    // ===== FAST PATH: FP-PL-Code — code word from the closing slide → send that lecture summary directly =====
    {
      const _plCodes = {
        'אושר': 'אנטומיה של אושר',
        'שחיקה': 'מניעת שחיקה',
        'תזונה': 'תזונה מונעת מחלות',
        'אריכות': 'אריכות ימים',
        'גיל המעבר': 'בריאות בהתאמה נשית גיל המעבר',
        'בינה': 'בינה מלאכותית בבריאות',
        'שחרור המוח הנעול': 'שחרור המוח הנעול',
        'הגנטיקה של האוטיזם': 'הגנטיקה של האוטיזם',
        'סטיילינג': 'כשהמוח והסטיילינג תרפי נפגשים',
      };
      const _c = text.trim().replace(/[*"'״.,]/g, '').replace(/\s+/g, ' ').trim();
      const _plcKeys = Object.keys(_plCodes);
      const _plcAllowed = !serviceRequest || serviceRequest.service_type === 'post_lecture';
      // כלל 2 — מילת קוד יחד עם "סיכום"/"הרצאה" → תמיד מותר (ספציפי, אין FP)
      let _hit = (_c.includes('סיכום') || _c.includes('הרצאה')) ? _plcKeys.find(k => _c.includes(k)) : null;
      // כלל 1 — מילה בודדת מדויקת → רק אם אין שיחה פעילה ממסלול אחר
      if (!_hit && _plcAllowed) _hit = _plcKeys.find(k => _c === k);
      if (_hit) {
        const _plcLecture = _plCodes[_hit];
        console.log(`FAST_PATH: FP-PL-Code "${_hit}" → "${_plcLecture}"`);
        try {
          const _plcMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
          const _plcFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`;
          const _plcAllPdfs = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'pdf' });
          const _plcPdf = _plcAllPdfs.find(p => p.sub_type === _plcLecture);
          if (_plcPdf && _plcPdf.url) {
            let _plcSr = (serviceRequest && serviceRequest.service_type === 'post_lecture') ? serviceRequest : null;
            if (!_plcSr) {
              _plcSr = await base44.asServiceRole.entities.ServiceRequest.create({
                contact_id: contact?.id || 'pending', contact_name: contact?.full_name || '',
                contact_phone: localPhone || phone, service_type: 'post_lecture',
                status: 'new_lead', conversation_id: conversationId,
              });
            }
            const _plcBlog = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'external_link', sub_type: 'blog' });
            const _plcBlogUrl = _plcBlog.length > 0 ? _plcBlog[0].url : '';
            const _plcPdfBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_pdf_sent' });
            const _plcPdfMsg = _plcPdfBc.length > 0 ? _plcPdfBc[0].content.replace('{שם_הרצאה}', _plcPdf.sub_type).replace('{קישור_בלוג}', _plcBlogUrl) : `הנה הסיכום של ההרצאה ${_plcPdf.sub_type} 🌸`;
            await fetch(_plcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plcPdfMsg }) });
            await new Promise(r => setTimeout(r, 1500));
            if (/\.pdf(\?.*)?$/i.test(_plcPdf.url)) {
              await fetch(_plcFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _plcPdf.url, fileName: `סיכום הרצאה - ${_plcPdf.sub_type}.pdf`, caption: '' }) });
            } else {
              await fetch(_plcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plcPdf.url }) });
            }
            const _plcMailBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_mailing_list' });
            if (_plcMailBc.length > 0) {
              await new Promise(r => setTimeout(r, 2000));
              await fetch(_plcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plcMailBc[0].content }) });
            }
            await updateSrWithTimeline(base44, _plcSr, { sub_type: _plcPdf.sub_type, current_step: 'awaiting_post_lecture_details' }, 'נשלח סיכום הרצאה (מילת קוד) — ' + _plcPdf.sub_type);
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plcode`, phone, direction: 'outgoing', text: `[fast_path_pl_code_direct_pdf] ${_plcPdf.sub_type}`, status: 'replied', chat_id: chatId, conversation_id: conversationId });
            try {
              await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text });
              await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _plcPdfMsg });
            } catch (_) {}
            return Response.json({ ok: true, fast_path: 'pl_code_direct_pdf_sent', lecture: _plcPdf.sub_type });
          }
        } catch (plcErr) { console.warn(`FP-PL-Code error: ${plcErr.message}`); }
      }
    }

    // ===== FAST PATH: FP-0 — welcome message for new user =====
    if (!contact && (!cachedConvSetting || cachedConvSetting.length === 0)) {
      try {
        const _fp0Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
        const _fp0Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'greeting' });
        if (_fp0Contents.length > 0) {
          await fetch(_fp0Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _fp0Contents[0].content }) });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp0`, phone, direction: 'outgoing', text: '[fast_path_fp0_greeting]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
          try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); } catch (_) {}
          return Response.json({ ok: true, fast_path: 'fp0_greeting' });
        }
      } catch (fp0Err) {}
    }

    // ===== FAST PATH: FP-PL-Details — MUST be BEFORE FP-Details to catch post_lecture details =====
    { const _pldMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      // Find post_lecture SR by conversation_id even if serviceRequest is null/different type
      let _pldSr = (serviceRequest?.service_type === 'post_lecture') ? serviceRequest : null;
      if (!_pldSr && conversationId) {
        try {
          const _pldByConv = await base44.asServiceRole.entities.ServiceRequest.filter({ conversation_id: conversationId, service_type: 'post_lecture' });
          if (_pldByConv.length > 0) {
            _pldByConv.sort((a, b) => new Date(b.created_date) - new Date(a.created_date));
            if (_pldByConv[0].status !== 'completed') _pldSr = _pldByConv[0];
          }
        } catch (_) {}
      }
      if (_pldSr && (_pldSr.current_step === 'awaiting_post_lecture_details' || _pldSr.current_step === 'awaiting_mailing_list_response') && (!contact || !contact.full_name || !contact.email || !contact.phone)) {
        const _pldEmailMatch = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
        const _pldPhoneMatch = text.replace(/[\-\s]/g, '').match(/0[5]\d{8}/);
        if (_pldEmailMatch && _pldPhoneMatch) {
          const _pldEmail = _pldEmailMatch[0].toLowerCase().trim(); const _pldPhone = _pldPhoneMatch[0];
          const _pldName = text.replace(_pldEmailMatch[0], '').replace(/0[5][\d\-\s]{8,12}/g, '').replace(/(^|\s)שמי\b\s*/g, ' ').replace(/(^|\s)שם:\s*/g, ' ').replace(/(^|\s)מספרי\b\s*/g, ' ').replace(/(^|\s)טלפון:\s*/g, ' ').replace(/(^|\s)מייל:\s*/g, ' ').replace(/(^|\s)email:\s*/gi, ' ').replace(/[,;:]/g, ' ').replace(/\s+/g, ' ').trim();
          if (_pldName.length >= 2) {
            try {
              const _pldExisting = await base44.asServiceRole.entities.Contact.filter({ phone: _pldPhone });
              let _pldContactId;
              if (_pldExisting.length === 0) { const _pldNewContact = await base44.asServiceRole.entities.Contact.create({ full_name: _pldName, phone: _pldPhone, email: _pldEmail, source: 'qr' }); _pldContactId = _pldNewContact.id; deduplicateContact(base44, _pldPhone).catch(() => {}); }
              else { _pldContactId = _pldExisting[0].id; }
              await updateSrWithTimeline(base44, _pldSr, { contact_id: _pldContactId, contact_name: _pldName, contact_phone: _pldPhone, contact_email: _pldEmail }, 'פרטי לקוח התקבלו ונשמרו — ' + _pldName);
              await fetch(_pldMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `תודה ${_pldName}! 🌸 הפרטים נשמרו.` }) });
              const [_pldRec, _pldBye, _pldSer] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_recommend' }), base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_final_goodbye' }), base44.asServiceRole.entities.Lecture.filter({ lecture_type: 'series' })]);
              if (_pldRec.length > 0) { await new Promise(r => setTimeout(r, 1500)); await fetch(_pldMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _pldRec[0].content }) }); }
              if (_pldSer.length > 0 && _pldSer[0].image_url) { await new Promise(r => setTimeout(r, 1500)); const _pldFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; await fetch(_pldFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _pldSer[0].image_url, fileName: 'סדרת הרצאות.jpg', caption: '' }) }); }
              if (_pldBye.length > 0) { await new Promise(r => setTimeout(r, 1500)); await fetch(_pldMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _pldBye[0].content }) }); }
              await updateSrWithTimeline(base44, _pldSr, { current_step: 'post_lecture_completed', status: 'completed' }, 'נשלחו המלצה + פרידה — מסלול פוסט הרצאה הושלם');
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_pld`, phone, direction: 'outgoing', text: '[fp_pl_details_recommend_bye]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
              try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: `תודה ${_pldName}! 🌸 הפרטים נשמרו.` }); } catch (_) {}
              return Response.json({ ok: true, fast_path: 'pl_details_recommend_goodbye' });
            } catch (pldErr) { console.warn(`FP-PL-Details error: ${pldErr.message}`); }
          }
        }
      }
    }

    // ===== FAST PATH: FP-Details — parse name+phone+email and send confirmation =====
    // SKIP for post_lecture — details are handled by FP-PL-Details above
    {
      const _detMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      const _detNeedsContact = !contact || !contact.full_name || !contact.email || !contact.phone;
      const _detIsPostLecture = serviceRequest?.service_type === 'post_lecture';
      if (_detNeedsContact && !_detIsPostLecture) {
        const _detEmailMatch = text.match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/);
        const _detPhoneMatch = text.replace(/[\-\s]/g, '').match(/0[5]\d{8}/);
        // Merge a follow-up email into an existing pending_contact_ (saved with name+phone, empty email)
        if (_detEmailMatch && !_detPhoneMatch) {
          const _detKey = `pending_contact_${phone}`;
          const _detExisting = await base44.asServiceRole.entities.SystemSetting.filter({ key: _detKey });
          if (_detExisting.length > 0) {
            let _detPending;
            try { _detPending = JSON.parse(_detExisting[0].value); } catch (_) { _detPending = null; }
            if (_detPending && _detPending.name && _detPending.phone && !_detPending.email) {
              const _detEmail = _detEmailMatch[0].toLowerCase().trim();
              const _detData = JSON.stringify({ name: _detPending.name, phone: _detPending.phone, email: _detEmail });
              await base44.asServiceRole.entities.SystemSetting.update(_detExisting[0].id, { value: _detData });
              const _detConfirmMsg = `הפרטים שלך:\n📛 שם: ${_detPending.name}\n📱 טלפון: ${_detPending.phone}\n📧 מייל: ${_detEmail}\n\nהאם הכל נכון? כתוב/י *כן* לאישור או תקנ/י את הפרט השגוי.`;
              await fetch(_detMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _detConfirmMsg }) });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_det_merge`, phone, direction: 'outgoing', text: '[fast_path_details_email_merged_confirm]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
              try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _detConfirmMsg }); } catch (_) {}
              return Response.json({ ok: true, fast_path: 'fp_details_email_merged_confirm' });
            }
          }
        }
        if (_detEmailMatch && _detPhoneMatch) {
          const _detEmail = _detEmailMatch[0].toLowerCase().trim();
          const _detPhone = _detPhoneMatch[0];
          const _detName = text.replace(_detEmailMatch[0], '').replace(/0[5][\d\-\s]{8,12}/g, '')
            .replace(/(^|\s)שמי\b\s*/g, ' ').replace(/(^|\s)שם:\s*/g, ' ').replace(/(^|\s)מספרי\b\s*/g, ' ').replace(/(^|\s)טלפון:\s*/g, ' ').replace(/(^|\s)מייל:\s*/g, ' ').replace(/(^|\s)email:\s*/gi, ' ')
            .replace(/[,;:]/g, ' ').replace(/\s+/g, ' ').trim();
          if (_detName.length >= 2) {
            const _detKey = `pending_contact_${phone}`;
            const _detData = JSON.stringify({ name: _detName, phone: _detPhone, email: _detEmail });
            const _detExisting = await base44.asServiceRole.entities.SystemSetting.filter({ key: _detKey });
            if (_detExisting.length > 0) { await base44.asServiceRole.entities.SystemSetting.update(_detExisting[0].id, { value: _detData }); }
            else { await base44.asServiceRole.entities.SystemSetting.create({ key: _detKey, value: _detData, category: 'whatsapp' }); }
            const _detConfirmMsg = `הפרטים שלך:\n📛 שם: ${_detName}\n📱 טלפון: ${_detPhone}\n📧 מייל: ${_detEmail}\n\nהאם הכל נכון? כתוב/י *כן* לאישור או תקנ/י את הפרט השגוי.`;
            await fetch(_detMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _detConfirmMsg }) });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_det`, phone, direction: 'outgoing', text: '[fast_path_details_confirm]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _detConfirmMsg }); } catch (_) {}
            return Response.json({ ok: true, fast_path: 'fp_details_confirm' });
          }
        }
        // Partial details: phone without email → save name+phone, ask only for the email
        else if (_detPhoneMatch && !_detEmailMatch) {
          const _detPhone = _detPhoneMatch[0];
          const _detName = text.replace(/0[5][\d\-\s]{8,12}/g, '')
            .replace(/(^|\s)שמי\b\s*/g, ' ').replace(/(^|\s)שם:\s*/g, ' ').replace(/(^|\s)מספרי\b\s*/g, ' ').replace(/(^|\s)טלפון:\s*/g, ' ')
            .replace(/[,;:]/g, ' ').replace(/\s+/g, ' ').trim();
          if (_detName.length >= 2) {
            const _detKey = `pending_contact_${phone}`;
            const _detData = JSON.stringify({ name: _detName, phone: _detPhone, email: '' });
            const _detExisting = await base44.asServiceRole.entities.SystemSetting.filter({ key: _detKey });
            if (_detExisting.length > 0) { await base44.asServiceRole.entities.SystemSetting.update(_detExisting[0].id, { value: _detData }); }
            else { await base44.asServiceRole.entities.SystemSetting.create({ key: _detKey, value: _detData, category: 'whatsapp' }); }
            const _detAskEmail = 'תודה! 🌸 כדי להשלים את הפרטים חסרה לי רק כתובת המייל שלך 📧';
            await fetch(_detMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _detAskEmail }) });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_det_partial`, phone, direction: 'outgoing', text: '[fast_path_details_ask_email]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _detAskEmail }); } catch (_) {}
            return Response.json({ ok: true, fast_path: 'fp_details_ask_email' });
          }
        }
      }
    }

    // ===== FAST PATH: FP-DetailsConfirm — "כן" after details → create Contact + send welcome =====
    // SKIP for post_lecture — no confirm loop needed
    {
      const _dcMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      const _dcNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      const _dcPositive = ['כן', 'נכון', 'הכל נכון', 'כן נכון', 'בטח', 'כמובן', 'אוקי', 'ok', 'סבבה', '👍', '✅'].includes(_dcNorm);
      const _dcIsPostLecture = serviceRequest?.service_type === 'post_lecture';
      if (_dcPositive && !contact && !_dcIsPostLecture) {
        const _dcKey = `pending_contact_${phone}`;
        const _dcSettings = await base44.asServiceRole.entities.SystemSetting.filter({ key: _dcKey });
        if (_dcSettings.length > 0) {
          try {
            const _dcData = JSON.parse(_dcSettings[0].value);
            // Guard: pending details still missing the email → don't create a Contact, re-ask for the email
            if (!_dcData.email) {
              const _dcAskEmail = 'כדי להשלים את הפרטים חסרה לי רק כתובת המייל שלך 📧';
              await fetch(_dcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _dcAskEmail }) });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_dc_ask_email`, phone, direction: 'outgoing', text: '[fast_path_details_confirm_missing_email]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
              return Response.json({ ok: true, fast_path: 'fp_details_confirm_missing_email' });
            }
            const _dcExisting = await base44.asServiceRole.entities.Contact.filter({ phone: _dcData.phone });
            if (_dcExisting.length === 0) {
              await base44.asServiceRole.entities.Contact.create({ full_name: _dcData.name, phone: _dcData.phone, email: _dcData.email, source: 'whatsapp' });
              deduplicateContact(base44, _dcData.phone).catch(() => {});
            }
            await base44.asServiceRole.entities.SystemSetting.delete(_dcSettings[0].id).catch(() => {});
            try {
              const _dcSrByConv = conversationId ? await base44.asServiceRole.entities.ServiceRequest.filter({ conversation_id: conversationId }) : [];
              for (const sr of _dcSrByConv) {
                if (!sr.contact_name || sr.contact_name === '' || sr.contact_id === 'pending') {
                  const _dcNewContact = await base44.asServiceRole.entities.Contact.filter({ phone: _dcData.phone });
                  const _dcCid = _dcNewContact.length > 0 ? _dcNewContact[0].id : sr.contact_id;
                  await updateSrWithTimeline(base44, sr, { contact_id: _dcCid, contact_name: _dcData.name, contact_phone: _dcData.phone, contact_email: _dcData.email }, 'פרטי לקוח אושרו ונשמרו — ' + _dcData.name);
                }
              }
            } catch (syncErr) {}
            const _dcWelcomeContents = await base44.asServiceRole.entities.BotContent.filter({ key: 'welcome' });
            const _dcWelcomeMsg = _dcWelcomeContents.length > 0 ? _dcWelcomeContents[0].content : 'ברוכ/ה הבא/ה! 😊';
            await fetch(_dcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _dcWelcomeMsg }) });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
            await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_dc`, phone, direction: 'outgoing', text: '[fast_path_details_saved_welcome]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _dcWelcomeMsg }); } catch (_) {}
            return Response.json({ ok: true, fast_path: 'fp_details_saved' });
          } catch (dcErr) {
            await base44.asServiceRole.entities.SystemSetting.delete(_dcSettings[0].id).catch(() => {});
          }
        }
      }
    }

    // FP-Consultation-Start removed — "2" is handled by the bot agent naturally

    // ===== FAST PATH: FP-Menu — main menu choice (1/2/3/4) creates ServiceRequest + routes to sub-menu =====
    // Prevents "4" (and other menu numbers) from reaching the LLM and looping back to the start.
    {
      const _mnMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      const _mnNorm = text.trim().replace(/[*"'״.]/g, '').toLowerCase();
      const _mnHasContact = contact && contact.full_name && contact.email && contact.phone;
      // Only treat as a menu choice when there is no active (non-completed) ServiceRequest in progress
      const _mnNoActiveSr = !serviceRequest || serviceRequest.status === 'completed';
      const _mnMap = {
        '1': 'legal', 'חוות דעת': 'legal', 'חוות דעת משפטית': 'legal', 'משפטי': 'legal',
        '2': 'consultation', 'ייעוץ': 'consultation',
        '3': 'clinic', 'קליניקה': 'clinic', 'השכרת קליניקה': 'clinic',
        '4': 'lectures', 'הרצאות': 'lectures',
      };
      const _mnServiceType = _mnHasContact && _mnNoActiveSr ? _mnMap[_mnNorm] : null;
      if (_mnServiceType) {
        try {
          const _mnSr = await base44.asServiceRole.entities.ServiceRequest.create({
            contact_id: contact.id, contact_name: contact.full_name, contact_phone: localPhone || phone,
            contact_email: contact.email, service_type: _mnServiceType, status: 'new_lead', conversation_id: conversationId,
          });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });

          if (_mnServiceType === 'lectures') {
            const _mnBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'lectures_welcome' });
            const _mnMsg = _mnBc.length > 0 ? _mnBc[0].content : 'סדרת הרצאות:\n1. סדרה מלאה\n2. הרצאה בודדת\n3. סדנת ביופידבק';
            await fetch(_mnMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _mnMsg }) });
            await updateSrWithTimeline(base44, _mnSr, { current_step: 'awaiting_lectures_type' }, 'נבחר מסלול הרצאות — נשלח תפריט סוג הרצאה');
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _mnMsg }); } catch (_) {}
          } else if (_mnServiceType === 'clinic') {
            const [_mnBc, _mnLinks] = await Promise.all([
              base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_welcome' }),
              base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'clinic', content_type: 'external_link' }),
            ]);
            const _mnR1 = _mnLinks.find(l => l.sub_type === 'room_1')?.url || '';
            const _mnR2 = _mnLinks.find(l => l.sub_type === 'room_2')?.url || '';
            const _mnMsg = [_mnR1, _mnR2].filter(Boolean).join('\n');
            for (const _mnLink of [_mnR1, _mnR2].filter(Boolean)) {
              await fetch(_mnMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _mnLink }) });
              await new Promise(r => setTimeout(r, 1000));
            }
            await updateSrWithTimeline(base44, _mnSr, { current_step: 'awaiting_clinic_anything_else', status: 'completed' }, 'נבחר מסלול קליניקה — נשלחו קישורי חדרים');
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _mnMsg }); } catch (_) {}
          } else if (_mnServiceType === 'legal') {
            const _mnBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'legal_explanation' });
            const _mnMsg = _mnBc.length > 0 ? _mnBc[0].content : 'שירות חוות דעת משפטית.\n\nמעוניין/ת להמשיך לשלב ההסכם? 📝';
            await fetch(_mnMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _mnMsg }) });
            await updateSrWithTimeline(base44, _mnSr, { current_step: 'awaiting_legal_reading_response' }, 'נבחר מסלול משפטי — נשלח הסבר שירות');
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _mnMsg }); } catch (_) {}
          } else if (_mnServiceType === 'consultation') {
            const [_mnBc, _mnVid] = await Promise.all([
              base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_video_intro' }),
              base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'video', sub_type: 'general' }),
            ]);
            const _mnVidUrl = _mnVid.length > 0 ? _mnVid[0].url : '';
            const _mnMsg = _mnBc.length > 0 ? _mnBc[0].content.replace('{קישור_סרטון}', _mnVidUrl) : `להבנת הייעוץ אנא צפה בסרטון:\n${_mnVidUrl}\nלאחר הצפייה רשום "צפיתי".`;
            await fetch(_mnMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _mnMsg }) });
            await updateSrWithTimeline(base44, _mnSr, { current_step: '' }, 'נבחר מסלול ייעוץ — נשלח סרטון הסבר');
            try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _mnMsg }); } catch (_) {}
          }
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_menu`, phone, direction: 'outgoing', text: `[fast_path_menu_${_mnServiceType}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId });
          return Response.json({ ok: true, fast_path: `menu_${_mnServiceType}` });
        } catch (mnErr) { console.warn(`FP-Menu error: ${mnErr.message}`); }
      }
    }

    // ===== FAST PATH: consultation disease selection =====
    {
      const DISEASE_MAP = { '1': 'פוריות', 'פוריות': 'פוריות', '2': 'הריון', 'הריון': 'הריון', '3': 'גיל המעבר', 'גיל המעבר': 'גיל המעבר', 'גיל': 'גיל המעבר', '4': 'סוכרת', 'סוכרת': 'סוכרת', '5': 'דיכאון', 'דיכאון': 'דיכאון', '6': 'מחלות מעי', 'מחלות מעי': 'מחלות מעי', 'מעי': 'מחלות מעי', '7': 'סרטן', 'סרטן': 'סרטן', '8': 'אוטיזם', 'אוטיזם': 'אוטיזם', 'אוטיזם ותסמונות גנטיות': 'אוטיזם' };
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_disease_selection') {
        const normalized = text.trim();
        const subType = DISEASE_MAP[normalized] || DISEASE_MAP[normalized.split(/[\s,\.]/)[0]];
        if (subType) {
          let fastPathDone = false;
          try {
            const fpVideos = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'video', sub_type: subType });
            if (fpVideos.length > 0) {
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', conversation_id: conversationId, chat_id: chatId });
              const _mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
              await fetch(_mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `מיד שולחת לך את המידע על ${subType} 💜` }) });
              const _fu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`;
              const _fpVideoUrl = fpVideos[0].url;
              const isAutism = subType === 'אוטיזם';
              let fpPdfs = [];
              if (!isAutism) {
                fpPdfs = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'pdf', sub_type: subType });
              }
              // Send video only if URL is not empty
              if (_fpVideoUrl) {
                if (/\.(mp4|mov|avi|mkv|webm)(\?.*)?$/i.test(_fpVideoUrl)) {
                  await fetch(_fu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _fpVideoUrl, fileName: `${subType}.mp4`, caption: '' }) });
                } else {
                  await fetch(_mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _fpVideoUrl }) });
                }
              }
              // Send PDF if exists
              if (!isAutism && fpPdfs.length > 0 && fpPdfs[0].url) {
                await new Promise(r => setTimeout(r, 1000));
                if (/\.pdf(\?.*)?$/i.test(fpPdfs[0].url)) { await fetch(_fu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: fpPdfs[0].url, fileName: `${subType}.pdf`, caption: '' }) }); }
                else { await fetch(_mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: fpPdfs[0].url }) }); }
              }
              await new Promise(r => setTimeout(r, 1000));
              const hasPdf = !isAutism && fpPdfs.length > 0 && fpPdfs[0].url;
              const hasVideo = !!_fpVideoUrl;
              const confirmMsg = (hasVideo && hasPdf) ? 'לאחר שצפית וקראת, אנא רשמי *"צפיתי וקראתי"* 🌸' : hasPdf ? 'לאחר שקראת, אנא רשמי *"קראתי"* 🌸' : 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸';
              await fetch(_mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: confirmMsg }) });
              if (serviceRequest) await updateSrWithTimeline(base44, serviceRequest, { sub_type: subType, current_step: '' }, 'נשלח חומר בנושא ' + subType);
              await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp`, phone, direction: 'outgoing', text: `[fast_path] ${subType}`, status: 'replied', chat_id: chatId });
              fastPathDone = true;
            }
          } catch (fpErr) {}
          if (fastPathDone) return Response.json({ ok: true, fast_path: true, subType });
        }
      }
    }
    // ===== FP-C1b consultation "צפיתי" at awaiting_topic_choice → resend topic menu =====
    { const _c1bMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c1bNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_topic_choice' && ['צפיתי', 'צפיתי וקראתי'].includes(_c1bNorm)) {
        try { const _c1bContents = await base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_topic_selection' });
          if (_c1bContents.length > 0) { await fetch(_c1bMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c1bContents[0].content }) }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c1b`, phone, direction: 'outgoing', text: '[fast_path_c1b_resend_topic_menu]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _c1bContents[0].content }); } catch (_) {} return Response.json({ ok: true, fast_path: 'c1b_resend_topic_menu' }); }
        } catch (e) {} } }
    // ===== FP-C1 consultation "צפיתי" → topic selection =====
    { const _c1Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c1Norm = text.trim().replace(/[*"'״]/g, '');
      if (serviceRequest?.service_type === 'consultation' && !serviceRequest?.sub_type && !serviceRequest?.current_step && _c1Norm === 'צפיתי') {
        try { const _c1Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_topic_selection' });
          if (_c1Contents.length > 0) { await fetch(_c1Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c1Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_topic_choice' }, 'נשלח תפריט בחירת נושא (ייעוץ)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c1`, phone, direction: 'outgoing', text: '[fast_path_c1_topic_selection]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c1_topic_selection' }); }
        } catch (e) {} } }
    // ===== FP-C2 autism choice =====
    { const _c2Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c2Fu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; const _c2Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_topic_choice' && ['1', 'אוטיזם', 'אוטיזם ותסמונות גנטיות'].includes(_c2Norm)) {
        try { const _c2Videos = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'video', sub_type: 'אוטיזם' });
          if (_c2Videos.length > 0) { const _c2Url = _c2Videos[0].url; await fetch(_c2Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מיד שולחת לך את הסרטון על אוטיזם 💜' }) }); if (/\.(mp4|mov|avi|mkv|webm)(\?.*)?$/i.test(_c2Url)) { await fetch(_c2Fu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _c2Url, fileName: 'אוטיזם.mp4', caption: '' }) }); } else { await fetch(_c2Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c2Url }) }); } await fetch(_c2Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸' }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: 'אוטיזם', current_step: 'awaiting_tsafiti_autism' }, 'נשלח סרטון אוטיזם'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c2`, phone, direction: 'outgoing', text: '[fast_path_c2_autism]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c2_autism' }); }
        } catch (e) {} } }
    // ===== FP-C3 chronic diseases menu =====
    { const _c3Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c3Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_topic_choice' && ['2', 'מחלות', 'מחלות כרוניות', 'מחלות כרוניות אחרות'].includes(_c3Norm)) {
        try { const _c3Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_chronic_diseases' });
          if (_c3Contents.length > 0) { await fetch(_c3Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c3Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_disease_selection' }, 'נשלח תפריט מחלות כרוניות'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c3`, phone, direction: 'outgoing', text: '[fast_path_c3_chronic_menu]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c3_chronic_menu' }); }
        } catch (e) {} } }
    // ===== FP-C4 autism tsafiti → additional reading =====
    { const _c4Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c4Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.sub_type === 'אוטיזם' && _c4Norm === 'צפיתי') {
        try { const _c4Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'additional_reading_offer' });
          if (_c4Contents.length > 0) { await fetch(_c4Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c4Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_additional_reading_response' }, 'הוצעה קריאה נוספת (אוטיזם)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c4`, phone, direction: 'outgoing', text: '[fast_path_c4_additional_reading]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c4_additional_reading' }); }
        } catch (e) {} } }
    // ===== FP-C6 additional reading yes =====
    { const _c6Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c6Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_additional_reading_response' && ['כן','בטח','אשמח','כמובן','יאללה','קדימה','סבבה','אוקי','ok','בוא נמשיך','רוצה','מעוניינת'].includes(_c6Norm)) {
        try { const [_c6Sc, _c6Cq] = await Promise.all([base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'external_link', sub_type: 'additional_reading' }), base44.asServiceRole.entities.BotContent.filter({ key: 'continue_process_question' })]);
          if (_c6Sc.length > 0 && _c6Sc[0].url && _c6Cq.length > 0) { await fetch(_c6Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c6Sc[0].url }) }); await fetch(_c6Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c6Cq[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_continue_process' }, 'נשלח קישור קריאה נוספת'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c6`, phone, direction: 'outgoing', text: '[fast_path_c6_additional_reading_url]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c6_additional_reading_yes' }); }
        } catch (e) {} } }
    // ===== FP-C7 additional reading no → privacy =====
    { const _c7Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c7Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_additional_reading_response' && ['לא','לא תודה','לא עכשיו','לא צריך','לא רוצה'].includes(_c7Norm)) {
        try { const _c7Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_privacy_message' });
          if (_c7Contents.length > 0) { await fetch(_c7Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c7Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_privacy_response' }, 'נשלחה הודעת פרטיות'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c7`, phone, direction: 'outgoing', text: '[fast_path_c7_privacy]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c7_skip_reading_to_privacy' }); }
        } catch (e) {} } }
    // ===== FP-C8 continue process yes → privacy =====
    { const _c8Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c8Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_continue_process' && ['כן','בטח','אשמח','כמובן','יאללה','קדימה','סבבה','אוקי','ok','בוא נמשיך','רוצה','מעוניינת'].includes(_c8Norm)) {
        try { const _c8Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_privacy_message' });
          if (_c8Contents.length > 0) { await fetch(_c8Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c8Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_privacy_response' }, 'נשלחה הודעת פרטיות'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c8`, phone, direction: 'outgoing', text: '[fast_path_c8_privacy]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c8_continue_to_privacy' }); }
        } catch (e) {} } }
    // ===== FP-C9 privacy confirmed → questionnaire =====
    { const _c9Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c9Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.current_step === 'awaiting_privacy_response' && ['כן','בטח','אשמח','כמובן','יאללה','קדימה','סבבה','אוקי','ok','כו','בוא נמשיך','רוצה','מעוניינת'].includes(_c9Norm)) {
        try { const [_c9Contents, _c9Sc] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'consultation_questionnaire_only' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'consultation', content_type: 'questionnaire' })]);
          if (_c9Contents.length > 0 && _c9Sc.length > 0) { const _c9Msg = _c9Contents[0].content.replace('{קישור_שאלון}', _c9Sc[0].url); await fetch(_c9Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c9Msg }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_questionnaire_completion' }, 'נשלח קישור שאלון'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c9`, phone, direction: 'outgoing', text: '[fast_path_c9_questionnaire_link]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c9_questionnaire_link' }); }
        } catch (e) {} } }
    // ===== FP-C5 chronic disease tsafiti-v-karati =====
    { const _c5Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _c5Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'consultation' && serviceRequest?.sub_type && serviceRequest?.sub_type !== 'אוטיזם' && (_c5Norm === 'צפיתי וקראתי' || _c5Norm.startsWith('צפיתי וקרא'))) {
        try { const _c5Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'additional_reading_offer' });
          if (_c5Contents.length > 0) { await fetch(_c5Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _c5Contents[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_additional_reading_response' }, 'הוצעה קריאה נוספת'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_c5`, phone, direction: 'outgoing', text: '[fast_path_c5_additional_reading_offer]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'c5_additional_reading_offer' }); }
        } catch (e) {} } }
    // ===== FP-U1 "המשך" → location_directions =====
    { const _u1Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _u1Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (_u1Norm === 'המשך' && serviceRequest?.service_type !== 'post_lecture' && serviceRequest?.service_type !== 'legal' && serviceRequest?.service_type !== 'lectures' && serviceRequest?.status === 'scheduled') {
        try { const [_u1Dir, _u1Prompt, _u1Waze] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'location_directions' }), base44.asServiceRole.entities.BotContent.filter({ key: 'post_directions_prompt' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'general', content_type: 'external_link', sub_type: 'waze' })]);
          if (_u1Dir.length > 0 && _u1Prompt.length > 0) { let _u1DirMsg = _u1Dir[0].content; if (_u1Waze.length > 0 && _u1Waze[0].url) _u1DirMsg += '\n\n🚗 ניווט בווייז:\n' + _u1Waze[0].url; await fetch(_u1Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _u1DirMsg }) }); await fetch(_u1Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _u1Prompt[0].content }) }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_u1`, phone, direction: 'outgoing', text: '[fast_path_u1_directions]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'u1_location_directions' }); }
        } catch (e) {} } }
    // ===== FP-U2 "קבעתי" =====
    { const _u2Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _u2Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (_u2Norm === 'קבעתי') { try { const _u2Contents = await base44.asServiceRole.entities.BotContent.filter({ key: 'appointment_confirmed' }); if (_u2Contents.length > 0) { await fetch(_u2Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _u2Contents[0].content }) }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_u2`, phone, direction: 'outgoing', text: '[fast_path_u2_appointment_confirmed]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'u2_appointment_confirmed' }); } } catch (e) {} } }
    // ===== FP-Goodbye =====
    { const _gbMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _gbNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (['סיום','סיום שיחה','ביי','להתראות','תודה סיום','יאללה ביי','סיימנו','סיימתי','זהו','תודה רבה סיום'].includes(_gbNorm) && serviceRequest) {
        try { const _gbBye = await base44.asServiceRole.entities.BotContent.filter({ key: 'goodbye' }); const _gbMsg = _gbBye.length > 0 ? _gbBye[0].content : 'שמחתי לשוחח, שיהיה לך יום נפלא 🌸'; await fetch(_gbMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _gbMsg }) }); await updateSrWithTimeline(base44, serviceRequest, { status: 'completed', current_step: 'completed' }, 'שיחה הסתיימה (פרידה)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_gb`, phone, direction: 'outgoing', text: '[fast_path_goodbye]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'goodbye' }); } catch (e) {} } }
    // ===== FP-L-Agreement =====
    { const _lAgMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lAgFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; const _lAgNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'legal' && serviceRequest?.current_step === 'awaiting_legal_reading_response' && ['כן','בטח','אשמח','כמובן','יאללה','קדימה','סבבה','אוקי','ok','רוצה','מעוניינת'].includes(_lAgNorm)) {
        try { const _lAgSc = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'legal', content_type: 'agreement' });
          if (_lAgSc.length > 0) { const _lAgUrl = _lAgSc[0].url; await fetch(_lAgMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'הנה ההסכם לקריאה 📋\nלאחר שקראת, אנא רשמי *"קראתי"*.' }) }); if (/\.pdf(\?.*)?$/i.test(_lAgUrl)) { await fetch(_lAgFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _lAgUrl, fileName: 'הסכם שירות משפטי.pdf', caption: '' }) }); } else { await fetch(_lAgMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lAgUrl }) }); } await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_legal_karati_agreement' }, 'נשלח הסכם לקריאה (משפטי)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l_ag`, phone, direction: 'outgoing', text: '[fast_path_l_agreement]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'l_agreement' }); }
        } catch (e) {} } }
    // ===== FP-L-Karati-Agreement =====
    { const _lKaMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lKaNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'legal' && serviceRequest?.current_step === 'awaiting_legal_karati_agreement' && _lKaNorm === 'קראתי') {
        try { const _lKaBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'legal_payment_request' });
          if (_lKaBc.length > 0) { await fetch(_lKaMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lKaBc[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { agreement_confirmed: true, current_step: 'awaiting_legal_payment' }, 'הסכם אושר — נשלחה בקשת תשלום'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l_ka`, phone, direction: 'outgoing', text: '[fast_path_l_karati_agreement_bank_transfer]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'l_karati_agreement_bank_transfer' }); }
        } catch (e) {} } }
    // ===== FP-L-Receipt =====
    { const _lRcMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`;
      if (serviceRequest?.service_type === 'legal' && serviceRequest?.current_step === 'awaiting_legal_payment') {
        try { const _lRcBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'legal_receipt_received' }); const _lRcMsg = _lRcBc.length > 0 ? _lRcBc[0].content : 'תודה! קיבלנו את ההודעה. הצוות יבדוק ויאשר בהקדם 🙏'; await fetch(_lRcMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lRcMsg }) }); await base44.asServiceRole.entities.ServiceRequest.update(serviceRequest.id, { status: 'pending_human', current_step: 'awaiting_admin_payment_approval' }); base44.asServiceRole.functions.invoke('notifyAdmin', { service_request_id: serviceRequest.id, reason: 'אישור תשלום העברה בנקאית — מסלול Legal', context_message: `לקוח: ${serviceRequest.contact_name || phone}\nהודעה: ${text.substring(0, 200)}` }).catch(() => {}); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l_rc`, phone, direction: 'outgoing', text: '[fast_path_l_receipt_pending_human]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.ServiceRequestTimeline.create({ service_request_id: serviceRequest.id, event_type: 'status_change', description: 'לקוח שלח אישור העברה — ממתין לאישור אדמין', old_value: 'awaiting_legal_payment', new_value: 'pending_human' }); return Response.json({ ok: true, fast_path: 'l_receipt_pending_human' }); } catch (e) {} } }
    // ===== FP-L-AdminApproval =====
    { const _lAdMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lAdNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (['כן', 'אישור', 'מאושר', 'אושר'].includes(_lAdNorm)) {
        try { const _lAdSettings = await base44.asServiceRole.entities.SystemSetting.filter({ key: 'admin_whatsapp_phone' }); const _lAdAdminPhone = _lAdSettings.length > 0 ? _lAdSettings[0].value : '';
          if (_lAdAdminPhone && (phone === _lAdAdminPhone || localPhone === _lAdAdminPhone.replace('972', '0'))) { const _lAdPending = await base44.asServiceRole.entities.ServiceRequest.filter({ status: 'pending_human', service_type: 'legal' }); const _lAdReq = _lAdPending.length > 0 ? _lAdPending.sort((a, b) => new Date(b.updated_date) - new Date(a.updated_date))[0] : null;
            if (_lAdReq) { await base44.asServiceRole.entities.ServiceRequest.update(_lAdReq.id, { status: 'paid', payment_confirmed: true, current_step: 'send_privacy_message', pending_bot_message: 'paid_legal' }); await fetch(_lAdMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `✅ תשלום אושר עבור ${_lAdReq.contact_name || 'לקוח'}. ההודעה הבאה נשלחת ללקוח.` }) }); await base44.asServiceRole.entities.ServiceRequestTimeline.create({ service_request_id: _lAdReq.id, event_type: 'payment', description: 'תשלום אושר ידנית על ידי אדמין (WhatsApp)', old_value: 'pending_human', new_value: 'paid' }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l_ad`, phone, direction: 'outgoing', text: '[fast_path_l_admin_approval]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'l_admin_approval', approved_request: _lAdReq.id }); } }
        } catch (e) {} } }
    // ===== FP-L-Docs =====
    { const _lDMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lDNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'legal' && serviceRequest?.payment_confirmed === true && ['שלחתי', 'המשך', 'שלחתי את המסמכים', 'שלחתי מסמכים'].some(t => _lDNorm === t || _lDNorm.startsWith('שלח'))) {
        try { const [_lDMeeting, _lDCal] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'legal_meeting' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'legal', content_type: 'external_link', sub_type: 'legal_calendar' })]);
          if (_lDMeeting.length > 0 && _lDCal.length > 0) { await fetch(_lDMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lDMeeting[0].content + '\n' + _lDCal[0].url }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_legal_meeting_booking' }, 'נשלח קישור לקביעת פגישה (משפטי)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l_docs`, phone, direction: 'outgoing', text: '[fast_path_l_docs_meeting_link]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'l_docs_meeting_link' }); }
        } catch (e) {} } }
    // ===== FP-L1 legal שלחתי → in_review =====
    { const _l1Mu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _l1Norm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'legal' && serviceRequest?.payment_confirmed === true && !serviceRequest?.documents_received && ['שלחתי','שלחתי מסמכים','שלחתי את המסמכים','שלחתי הכל','נשלח'].includes(_l1Norm)) {
        try { await fetch(_l1Mu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'תודה! קיבלנו את המסמכים 📁\nנבדוק ונחזור אליך בהקדם 🙏' }) }); const _l1Old = serviceRequest.status; await base44.asServiceRole.entities.ServiceRequest.update(serviceRequest.id, { documents_received: true, status: 'in_review', current_step: 'legal_documents_received' }); await base44.asServiceRole.entities.ServiceRequestTimeline.create({ service_request_id: serviceRequest.id, event_type: 'status_change', description: 'מסמכים התקבלו — זוהה אוטומטית מ-WhatsApp', old_value: _l1Old, new_value: 'in_review' }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_l1`, phone, direction: 'outgoing', text: '[fast_path_l1_docs_received]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'l1_documents_received' }); } catch (e) {} } }
    // ===== FP-Clinic-Room =====
    { const _crMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _crFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; const _crNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase(); const _crRoomMap = { '1': 'חדר שיחה', 'שיחה': 'חדר שיחה', 'חדר שיחה': 'חדר שיחה', '2': 'חדר טיפול', 'טיפול': 'חדר טיפול', 'חדר טיפול': 'חדר טיפול', '3': 'חדר רופא', 'רופא': 'חדר רופא', 'חדר רופא': 'חדר רופא', 'חדר עם רופא': 'חדר רופא' }; const _crSubType = _crRoomMap[_crNorm];
      if (serviceRequest?.service_type === 'clinic' && serviceRequest?.current_step === 'awaiting_clinic_room_type' && _crSubType) {
        try { const [_crImages, _crVideos] = await Promise.all([base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'clinic', content_type: 'image', sub_type: _crSubType }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'clinic', content_type: 'video', sub_type: _crSubType })]);
          if (_crImages.length > 0 || _crVideos.length > 0) { await fetch(_crMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `מיד שולחת לך מידע על ${_crSubType} 💜` }) }); if (_crImages.length > 0) { await fetch(_crFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _crImages[0].url, fileName: `תמונת ${_crSubType}.jpg`, caption: '' }) }); } if (_crVideos.length > 0) { await new Promise(r => setTimeout(r, 1000)); await fetch(_crMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `הנה סרטון של ${_crSubType}:\n${_crVideos[0].url}` }) }); } await new Promise(r => setTimeout(r, 1000)); await fetch(_crMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸' }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: _crSubType, current_step: 'awaiting_clinic_tsafiti' }, 'נשלח מידע על ' + _crSubType); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_cr`, phone, direction: 'outgoing', text: '[fast_path_clinic_room]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'clinic_room' }); }
        } catch (e) {} } }
    // ===== FP-Clinic-Tsafiti =====
    { const _ctMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _ctNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'clinic' && serviceRequest?.current_step === 'awaiting_clinic_tsafiti' && _ctNorm === 'צפיתי') {
        try { const [_ctInfo, _ctPrice] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_info' }), base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_price_message' })]);
          if (_ctInfo.length > 0 && _ctPrice.length > 0) { await fetch(_ctMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ctInfo[0].content }) }); await new Promise(r => setTimeout(r, 1000)); await fetch(_ctMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ctPrice[0].content }) }); await new Promise(r => setTimeout(r, 1000)); await fetch(_ctMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'לאחר שקראת, אנא רשמי *"קראתי"* 🌸' }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_karati' }, 'נשלח מידע ומחיר קליניקה'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_ct`, phone, direction: 'outgoing', text: '[fast_path_clinic_tsafiti]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'clinic_tsafiti' }); }
        } catch (e) {} } }
    // ===== FP-Clinic-Karati =====
    { const _ckMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _ckNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'clinic' && serviceRequest?.current_step === 'awaiting_clinic_karati' && _ckNorm === 'קראתי') {
        try { const _ckSc = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'clinic', content_type: 'external_link' });
          if (_ckSc.length > 0) { await fetch(_ckMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מעולה! הנה הקישור לתיאום פגישה 📅\n\n' + _ckSc[0].url }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_appointment' }, 'נשלח קישור תיאום קליניקה'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_ck`, phone, direction: 'outgoing', text: '[fast_path_clinic_karati]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'clinic_karati' }); }
        } catch (e) {} } }
    // ===== FP-Clinic-Veteran =====
    { const _cvMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _cvNorm = text.trim().replace(/[*"'\u05F4]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'clinic' && (!serviceRequest?.current_step || serviceRequest?.current_step === '' || serviceRequest?.current_step === 'awaiting_clinic_choice') && ['1', 'ותיק', 'שוכר ותיק', 'שוכרת ותיקה'].includes(_cvNorm)) {
        try { const _cvBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_existing_code_question' });
          if (_cvBc.length > 0) { await fetch(_cvMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _cvBc[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_code_response' }, 'שוכר ותיק — נשאל על קוד'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_cv`, phone, direction: 'outgoing', text: '[fast_path_clinic_veteran]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'clinic_veteran' }); }
        } catch (e) {} } }
    // ===== FP-Clinic-New — "2"/מתעניין חדש → send room selection menu =====
    { const _cnMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _cnNorm = text.trim().replace(/[*"'\u05F4]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'clinic' && (!serviceRequest?.current_step || serviceRequest?.current_step === '' || serviceRequest?.current_step === 'awaiting_clinic_choice') && ['2', 'חדש', 'מתעניין חדש', 'מתעניינת חדשה', 'מתעניין', 'מתעניינת'].includes(_cnNorm)) {
        try { const _cnBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_room_selection' });
          const _cnMsg = _cnBc.length > 0 ? _cnBc[0].content : 'מה סוג החדר שצריך?\n1. חדר שיחה\n2. חדר טיפול\n3. חדר רופא\n\nאנא רשום/י את מספר האפשרות.';
          await fetch(_cnMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _cnMsg }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_room_type' }, 'מתעניין חדש — נשלח תפריט בחירת חדר'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_cn`, phone, direction: 'outgoing', text: '[fast_path_clinic_new]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _cnMsg }); } catch (_) {} return Response.json({ ok: true, fast_path: 'clinic_new' });
        } catch (e) {} } }
    // ===== FP-Clinic-Code =====
    { const _ccrMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _ccrNorm = text.trim().replace(/[*"'\u05F4]/g, '').toLowerCase(); const _ccrYes = ['כן','בטח','כמובן','אשמח','סבבה','אוקי','ok'].includes(_ccrNorm); const _ccrNo = ['לא','לא תודה','לא צריך'].includes(_ccrNorm);
      if (serviceRequest?.service_type === 'clinic' && serviceRequest?.current_step === 'awaiting_clinic_code_response' && (_ccrYes || _ccrNo)) {
        try { if (_ccrYes) { const _ccrCode = await base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_secret_code' }); if (_ccrCode.length > 0) await fetch(_ccrMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ccrCode[0].content }) }); } await new Promise(r => setTimeout(r, 1000)); const _ccrAnything = await base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_anything_else' }); if (_ccrAnything.length > 0) await fetch(_ccrMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ccrAnything[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_anything_else' }, 'נשלח קוד/המשך — קליניקה'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_ccr`, phone, direction: 'outgoing', text: `[fast_path_clinic_code_${_ccrYes ? 'yes' : 'no'}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: `clinic_code_${_ccrYes ? 'yes' : 'no'}` }); } catch (e) {} } }
    // ===== FP-Clinic-Refer-Shalom — "anything else" step → refer to Shalom or goodbye =====
    { const _crsMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _crsNorm = text.trim().replace(/[*"'\u05F4?]/g, '').toLowerCase();
      const _crsNo = ['לא','לא תודה','לא צריך','זהו','סיימתי','אין','הכל טוב','הכל בסדר','תודה','תודה רבה','תודה!','מעולה','סבבה','אוקי','ok','👍','🙏'].includes(_crsNorm);
      const _crsYes = !_crsNo && _crsNorm.length > 0;
      if (serviceRequest?.service_type === 'clinic' && serviceRequest?.current_step === 'awaiting_clinic_anything_else') {
        try {
          if (_crsNo) {
            const _crsBye = await base44.asServiceRole.entities.BotContent.filter({ key: 'goodbye' });
            const _crsByeMsg = _crsBye.length > 0 ? _crsBye[0].content : 'שמחתי לשוחח, שיהיה לך יום נפלא 🌸';
            await fetch(_crsMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _crsByeMsg }) });
            await updateSrWithTimeline(base44, serviceRequest, { status: 'completed', current_step: 'completed' }, 'קליניקה — אין שאלות נוספות, פרידה');
          } else if (_crsYes) {
            const [_crsBc, _crsPhone] = await Promise.all([
              base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_refer_shalom' }),
              base44.asServiceRole.entities.SystemSetting.filter({ key: 'shalom_whatsapp_phone' }),
            ]);
            const _crsPhoneVal = _crsPhone.length > 0 ? _crsPhone[0].value : '';
            const _crsMsg = (_crsBc.length > 0 ? _crsBc[0].content : 'לשאלות נוספות ניתן לפנות לשלום אדרי בוואטסאפ 📱\nטלפון: {טלפון_שלום}').replace('{טלפון_שלום}', _crsPhoneVal);
            await fetch(_crsMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _crsMsg }) });
            await updateSrWithTimeline(base44, serviceRequest, { current_step: 'completed', status: 'completed' }, 'קליניקה — הופנה לשלום אדרי');
          } else {
            return Response.json({ ok: true, skipped: true });
          }
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_crs`, phone, direction: 'outgoing', text: `[fast_path_clinic_refer_shalom_${_crsNo ? 'no' : 'yes'}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId });
          try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); } catch (_) {}
          return Response.json({ ok: true, fast_path: `clinic_refer_shalom_${_crsNo ? 'no' : 'yes'}` });
        } catch (e) {} } }
    // ===== FP-Clinic-WantToPay =====
    { const _cwpMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _cwpNorm = text.trim().replace(/[*"'\u05F4]/g, '').toLowerCase(); const _cwpWantPay = (_cwpNorm.includes('מעוניין') || _cwpNorm.includes('מעוניינת') || _cwpNorm.includes('רוצה')) && _cwpNorm.includes('לשלם');
      if (serviceRequest?.service_type === 'clinic' && _cwpWantPay) {
        try { const [_cwpBc, _cwpPay, _cwpBit] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'clinic_payment_request' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'clinic', content_type: 'payment_link' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'general', content_type: 'image', sub_type: 'bit_qr' })]);
          if (_cwpBc.length > 0 && _cwpPay.length > 0) { const _cwpMsg = _cwpBc[0].content.replace('{קישור_תשלום}', _cwpPay[0].url); await fetch(_cwpMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _cwpMsg }) }); if (_cwpBit.length > 0 && _cwpBit[0].url) { await new Promise(r => setTimeout(r, 1500)); const _cwpFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; await fetch(_cwpFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _cwpBit[0].url, fileName: 'ברקוד ביט לתשלום.png', caption: '' }) }); } await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_clinic_payment' }, 'נשלחה בקשת תשלום קליניקה'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_cwp`, phone, direction: 'outgoing', text: '[fast_path_clinic_want_to_pay]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'clinic_want_to_pay' }); }
        } catch (e) {} } }
    // ===== FP-Lectures-Type =====
    { const _ltMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _ltFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; const _ltNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'lectures' && serviceRequest?.current_step === 'awaiting_lectures_type') {
        const _ltIsSeries = ['1','סדרה','הרצאות סדרה','סדרת הרצאות'].includes(_ltNorm); const _ltIsSingle = ['2','בודדת','הרצאה בודדת','הרצאה'].includes(_ltNorm); const _ltIsBio = ['3','ביופידבק','ביופידבק/ניהול כאב','ניהול כאב','סדנה','סדנת ביופידבק'].includes(_ltNorm);
        if (_ltIsSeries || _ltIsSingle || _ltIsBio) { try {
          if (_ltIsSeries) { const _ltSeriesLectures = await base44.asServiceRole.entities.Lecture.filter({ lecture_type: 'series' }); if (!_ltSeriesLectures.length) throw new Error('nf'); const _ltSeries = _ltSeriesLectures[0]; await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מיד שולחת לך מידע על סדרת ההרצאות 📚' }) }); if (_ltSeries.image_url) { await new Promise(r => setTimeout(r, 1000)); await fetch(_ltFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _ltSeries.image_url, fileName: 'סדרת הרצאות.jpg', caption: '' }) }); } if (_ltSeries.video_url) { await new Promise(r => setTimeout(r, 1000)); if (/\.(mp4|mov|avi|mkv|webm)(\?.*)?$/i.test(_ltSeries.video_url)) { await fetch(_ltFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _ltSeries.video_url, fileName: 'סדרת הרצאות.mp4', caption: '' }) }); } else { await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ltSeries.video_url }) }); } } if (_ltSeries.pdf_url) { await new Promise(r => setTimeout(r, 1000)); await fetch(_ltFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _ltSeries.pdf_url, fileName: 'סדרת הרצאות.pdf', caption: '' }) }); } await new Promise(r => setTimeout(r, 1000)); const _ltSeriesConfirm = (_ltSeries.video_url && (_ltSeries.image_url || _ltSeries.pdf_url)) ? 'לאחר שצפית וקראת, אנא רשמי *"צפיתי וקראתי"* 🌸' : _ltSeries.video_url ? 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸' : 'לאחר שקראת, אנא רשמי *"קראתי"* 🌸'; await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ltSeriesConfirm }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: 'series', current_step: 'awaiting_lectures_series_karati' }, 'נשלח מידע סדרת הרצאות (קטלוג)'); }
          else if (_ltIsSingle) { const _ltBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'lectures_single_list' }); if (!_ltBc.length) throw new Error('nf'); await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ltBc[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: 'single', current_step: 'awaiting_lecture_single_selection' }, 'נשלחה רשימת הרצאות בודדות'); }
          else { const _ltBioLectures = await base44.asServiceRole.entities.Lecture.filter({ lecture_type: 'workshop' }); if (!_ltBioLectures.length) throw new Error('nf'); const _ltBioLecture = _ltBioLectures[0]; await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מיד שולחת לך מידע על סדנת הביופידבק 💜' }) }); if (_ltBioLecture.video_url) await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ltBioLecture.video_url }) }); if (_ltBioLecture.pdf_url) { await new Promise(r => setTimeout(r, 1000)); await fetch(_ltFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _ltBioLecture.pdf_url, fileName: 'סדנת ביופידבק.pdf', caption: '' }) }); } await new Promise(r => setTimeout(r, 1000)); const _ltBioConfirm = (_ltBioLecture.video_url && _ltBioLecture.pdf_url) ? 'לאחר שצפית וקראת, אנא רשמי *"צפיתי וקראתי"* 🌸' : _ltBioLecture.video_url ? 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸' : 'לאחר שקראת, אנא רשמי *"קראתי"* 🌸'; await fetch(_ltMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _ltBioConfirm }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: 'biofeedback', current_step: 'awaiting_lectures_biofeedback_karati' }, 'נשלח מידע סדנת ביופידבק'); }
          const _ltLabel = _ltIsSeries ? 'series' : _ltIsSingle ? 'single' : 'biofeedback'; await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_lt`, phone, direction: 'outgoing', text: `[fast_path_lectures_type_${_ltLabel}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: `lectures_type_${_ltLabel}` }); } catch (e) {} } } }
    // ===== FP-Lectures-Single-Selection =====
    { const _lsMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lsFu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`; const _lsNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase(); const _lsNum = parseInt(_lsNorm, 10);
      if (serviceRequest?.service_type === 'lectures' && serviceRequest?.current_step === 'awaiting_lecture_single_selection' && !isNaN(_lsNum) && _lsNum >= 1 && _lsNum <= 9) {
        try { const _lsAll = await base44.asServiceRole.entities.Lecture.filter({ lecture_type: 'single' }); _lsAll.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)); const _lsLecture = _lsAll[_lsNum - 1];
          if (_lsLecture) { await fetch(_lsMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: `מיד שולחת לך: ${_lsLecture.title} 💜` }) }); if (_lsLecture.video_url) await fetch(_lsMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lsLecture.video_url }) }); if (_lsLecture.pdf_url) { await new Promise(r => setTimeout(r, 1000)); await fetch(_lsFu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: _lsLecture.pdf_url, fileName: `${_lsLecture.title}.pdf`, caption: '' }) }); } await new Promise(r => setTimeout(r, 1000)); const _lsConfirm = (_lsLecture.video_url && _lsLecture.pdf_url) ? 'לאחר שצפית וקראת, אנא רשמי *"צפיתי וקראתי"* 🌸' : _lsLecture.video_url ? 'לאחר שצפית, אנא רשמי *"צפיתי"* 🌸' : 'לאחר שקראת, אנא רשמי *"קראתי"* 🌸'; await fetch(_lsMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _lsConfirm }) }); await updateSrWithTimeline(base44, serviceRequest, { sub_type: _lsLecture.title, current_step: 'awaiting_lecture_single_karati' }, 'נשלח מידע על הרצאה: ' + _lsLecture.title); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_ls`, phone, direction: 'outgoing', text: `[fast_path_lecture_single_${_lsNum}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: `lecture_single_${_lsNum}` }); }
        } catch (e) {} } }
    // ===== FP-Lectures-Karati =====
    { const _lkMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _lkNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'lectures' && ['awaiting_lectures_series_karati','awaiting_lectures_biofeedback_karati','awaiting_lecture_single_karati'].includes(serviceRequest?.current_step) && ['קראתי','צפיתי','צפיתי וקראתי'].includes(_lkNorm)) {
        const _lkCalSubType = serviceRequest.current_step === 'awaiting_lectures_series_karati' ? 'series_calendar' : serviceRequest.current_step === 'awaiting_lectures_biofeedback_karati' ? 'workshop_calendar' : 'lecture_calendar';
        try { const _lkSc = await base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'lectures', content_type: 'external_link', sub_type: _lkCalSubType });
          if (_lkSc.length > 0) { await fetch(_lkMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מעולה! הנה הקישור לתיאום 📅\n\n' + _lkSc[0].url }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_lectures_appointment' }, 'נשלח קישור תיאום הרצאה'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_lk`, phone, direction: 'outgoing', text: '[fast_path_lectures_karati]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'lectures_karati' }); }
        } catch (e) {} } }
    // ===== FP-PL-Karati =====
    { const _plkMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _plkNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'post_lecture' && serviceRequest?.current_step === 'awaiting_post_lecture_karati' && _plkNorm === 'קיבלתי') {
        try { if (!contact || !contact.full_name || !contact.email || !contact.phone) { const _plkDetBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_details_request' }); const _plkDetMsg = _plkDetBc.length > 0 ? _plkDetBc[0].content : 'תודה שהיית איתנו בהרצאה! בבקשה כתוב/י שם מלא, מייל וטלפון.'; await fetch(_plkMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plkDetMsg }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_post_lecture_details' }, 'נשלחה בקשת פרטים (פוסט הרצאה)'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plk_det`, phone, direction: 'outgoing', text: '[fast_path_pl_karati_details_request]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'pl_karati_details_request' }); }
          else { const [_plkBc, _plkBook] = await Promise.all([base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_book_offer' }), base44.asServiceRole.entities.ServiceContent.filter({ service_type: 'post_lecture', content_type: 'external_link', sub_type: 'book' })]); if (_plkBc.length > 0 && _plkBook.length > 0) { await fetch(_plkMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plkBc[0].content + '\n\n' + _plkBook[0].url }) }); await fetch(_plkMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'אנא רשמ/י *"הזמנתי"* או *"המשך"*' }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_book_response' }, 'נשלחה הצעת ספר'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plk`, phone, direction: 'outgoing', text: '[fast_path_pl_karati_book]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'pl_karati_book_offer' }); } }
        } catch (e) {} } }
    // ===== FP-PL-Book-Response =====
    { const _plbMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _plbNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      if (serviceRequest?.service_type === 'post_lecture' && serviceRequest?.current_step === 'awaiting_book_response' && (_plbNorm === 'הזמנתי' || ['המשך','לא','לא עכשיו'].includes(_plbNorm))) {
        try { if (_plbNorm === 'הזמנתי') await fetch(_plbMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: 'מעולה! שמחה שהזמנת 📖' }) }); const _plbMoreBc = await base44.asServiceRole.entities.BotContent.filter({ key: 'post_lecture_more_lectures' });
          if (_plbMoreBc.length > 0) { await new Promise(r => setTimeout(r, 500)); await fetch(_plbMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plbMoreBc[0].content }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_more_lectures' }, 'נשלחה הצעת הרצאות נוספות'); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plb`, phone, direction: 'outgoing', text: '[fast_path_pl_book_response]', status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: 'pl_book_response' }); }
        } catch (e) {} } }
    // ===== FP-PL-More =====
    { const _plmMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _plmNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase(); const _plmYes = ['כן','בטח','אשמח','כמובן'].includes(_plmNorm); const _plmNo = ['לא','לא תודה','לא עכשיו'].includes(_plmNorm);
      if (serviceRequest?.service_type === 'post_lecture' && serviceRequest?.current_step === 'awaiting_more_lectures' && (_plmYes || _plmNo)) {
        try { if (_plmYes) { const _plmWelcome = await base44.asServiceRole.entities.BotContent.filter({ key: 'lectures_welcome' }); await fetch(_plmMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plmWelcome.length > 0 ? _plmWelcome[0].content : 'נשמח לספר לך על סדרת ההרצאות שלנו! 📚' }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'awaiting_lectures_type' }, 'לקוח מעוניין בהרצאות נוספות'); }
          else { const _plmBye = await base44.asServiceRole.entities.BotContent.filter({ key: 'goodbye' }); await fetch(_plmMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _plmBye.length > 0 ? _plmBye[0].content : 'שמחתי לשוחח, שיהיה לך יום נפלא 🌸' }) }); await updateSrWithTimeline(base44, serviceRequest, { current_step: 'post_lecture_completed', status: 'completed' }, 'נשלחה פרידה — מסלול פוסט הרצאה הושלם'); }
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_plm`, phone, direction: 'outgoing', text: `[fast_path_pl_more_${_plmYes ? 'yes' : 'no'}]`, status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, fast_path: `pl_more_${_plmYes ? 'yes' : 'no'}` }); } catch (e) {} } }

    // ===== FP-C-Payment — consultation client reports payment → pending admin approval (prevents LLM creating duplicate SRs) =====
    { const _cpMu = `https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`; const _cpNorm = text.trim().replace(/[*"'״]/g, '').toLowerCase();
      const _cpIsPaymentMsg = ['שילמתי','העברתי','שולם','ביצעתי תשלום','ביצעתי את התשלום','התשלום בוצע','העברתי תשלום','שלחתי תשלום'].some(t => _cpNorm === t || _cpNorm.startsWith(t));
      if (serviceRequest?.service_type === 'consultation' && !serviceRequest?.payment_confirmed && _cpIsPaymentMsg && ['awaiting_questionnaire_completion','questionnaire_completed_awaiting_payment'].includes(serviceRequest?.current_step)) {
        try {
          // NO status change and NO admin approval — Bit/Paybox automation (paymentWebhook) updates status to 'paid' automatically.
          // This fast path only acknowledges the client and prevents the LLM from creating duplicate ServiceRequests.
          const _cpAckMsg = 'תודה על העדכון! 🙏 ברגע שהתשלום ייקלט במערכת נמשיך אוטומטית לשלב הבא. אין צורך לשלוח הודעות נוספות 🌸';
          await fetch(_cpMu, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: _cpAckMsg }) });
          await base44.asServiceRole.entities.ServiceRequestTimeline.create({ service_request_id: serviceRequest.id, event_type: 'system_note', description: 'לקוח דיווח על תשלום — ממתינים לקליטת התשלום באוטומציה (ביט/פייבוקס)' });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId });
          await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}_fp_cp`, phone, direction: 'outgoing', text: '[fast_path_consultation_payment_ack]', status: 'replied', chat_id: chatId, conversation_id: conversationId });
          try { await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: '[לקוח כתב]: ' + text }); await base44.asServiceRole.agents.addMessage(conversation, { role: 'assistant', content: _cpAckMsg }); } catch (_) {}
          return Response.json({ ok: true, fast_path: 'consultation_payment_ack' });
        } catch (e) {} } }

    // ===== END FAST PATH — SEND TO BOT =====
    // Inject state-context so the LLM knows where the client stands and does NOT restart the conversation.
    // This is additive only — no return, does not capture/block messages.
    let _ctxLine = '';
    try {
      const _ctxHasContact = !!(contact && contact.full_name && contact.email && contact.phone);
      if (serviceRequest) {
        const _ctxStatus = serviceRequest.status || '';
        const _ctxStep = serviceRequest.current_step || '';
        const _ctxType = serviceRequest.service_type || '';
        const _ctxIsClosed = _ctxStatus === 'completed' || _ctxStep === 'completed' || _ctxStep === 'post_lecture_completed';
        _ctxLine = `[הקשר מערכת — אל תתחיל את שיחת הפתיחה מחדש. ללקוח כבר יש פנייה קיימת (מזהה_פנייה=${serviceRequest.id}, פונה=${serviceRequest.contact_name || contact?.full_name || 'לא ידוע'}, סוג=${_ctxType || 'לא ידוע'}, סטטוס=${_ctxStatus || 'לא ידוע'}, שלב=${_ctxStep || 'ללא'}, פרטים מלאים=${_ctxHasContact ? 'כן' : 'לא'}). כשצריך לקרוא ל-notifyAdmin — השתמש תמיד ב-service_request_id הזה בלבד, אל תחפש פנייה אחרת. `;
        if (_ctxIsClosed) {
          _ctxLine += 'המסלול כבר הושלם. אם הלקוח כותב נימוס/תודה/סגירה — הגב בחום ובקצרה בלבד, בלי לפתוח תפריט מחדש. אם הוא מבקש שירות חדש במפורש — אז המשך כרגיל.]';
        } else if (!_ctxHasContact) {
          _ctxLine += 'הלקוח נמצא באמצע איסוף/אישור פרטים. אם הוא שולח תיקון או הבהרה לפרטים — התייחס לזה כתיקון פרטים, אל תפתח שיחה מחדש.]';
        } else {
          _ctxLine += 'המשך מהשלב הנוכחי, אל תחזור לפתיחה.]';
        }
      } else if (_ctxHasContact) {
        _ctxLine = '[הקשר מערכת — ללקוח יש כבר פרטים מלאים אך אין פנייה פעילה. אם הוא בוחר מספר מתפריט או מבקש שירות — המשך בהתאם, אל תבקש פרטים שוב.]';
      } else if (!contact && cachedConvSetting?.length > 0) {
        _ctxLine = '[הקשר מערכת — הודעת הפתיחה ובקשת הפרטים (שם, טלפון, מייל) כבר נשלחו לפונה. אל תשלח greeting מחדש! בדוק אילו פרטים הפונה כבר מסר בהודעה הנוכחית ובקש רק את החסרים.]';
      }
    } catch (_ctxErr) {}
    await base44.asServiceRole.agents.addMessage(conversation, { role: 'user', content: (_ctxLine ? _ctxLine + '\n\n' : '') + text });
    const expectedIndex = msgCountBefore + 1;
    const logRecord = await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: idMessage || `wa_${Date.now()}`, phone, direction: 'incoming', text: text.substring(0, 500), status: 'pending_reply', conversation_id: conversationId, chat_id: chatId, message_count_at_send: expectedIndex });

    let botReply = '';
    const pollStart = Date.now();
    let lastTypingRefresh = pollStart;
    let sentReassurance = false;
    while (Date.now() - pollStart < 25000) {
      await new Promise(r => setTimeout(r, 500));
      if (Date.now() - lastTypingRefresh > 6000) { lastTypingRefresh = Date.now(); fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendTyping/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, typingTime: 8000 }) }).catch(() => {}); }
      const freshConv = await base44.asServiceRole.agents.getConversation(conversationId);
      const msgs = freshConv.messages || [];
      if (msgs.length > expectedIndex) { for (let i = msgs.length - 1; i >= expectedIndex; i--) { if (msgs[i].role === 'assistant' && msgs[i].content && msgs[i].content !== '<empty message>') { botReply = msgs[i].content; break; } } if (botReply) break; }
    }

    if (botReply) {
      const fileTagRegex = /\[FILE:(https?:\/\/[^\]:]+):([^\]]+)\]/g; const filesToSend = []; let cleanText = botReply; let match;
      while ((match = fileTagRegex.exec(botReply)) !== null) { filesToSend.push({ url: match[1], fileName: match[2] }); cleanText = cleanText.replace(match[0], ''); }
      cleanText = cleanText.replace(/\n{3,}/g, '\n\n').trim();
      let sendOk = true;
      if (cleanText) { const sendResp = await fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendMessage/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, message: cleanText }) }); if (!sendResp.ok) sendOk = false; }
      for (const file of filesToSend) { try { await fetch(`https://7103.api.greenapi.com/waInstance${instanceId}/sendFileByUrl/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, urlFile: file.url, fileName: file.fileName, caption: '' }) }); } catch (fileErr) {} }
      if (sendOk) { await base44.asServiceRole.entities.WhatsAppMessageLog.update(logRecord.id, { status: 'replied' }); await base44.asServiceRole.entities.WhatsAppMessageLog.create({ id_message: `out_${Date.now()}`, phone, direction: 'outgoing', text: botReply.substring(0, 500), status: 'replied', chat_id: chatId, conversation_id: conversationId }); return Response.json({ ok: true, replied: true, files: filesToSend.length }); }
    }
    return Response.json({ ok: true, queued: true });
  } catch (error) {
    console.error('greenApiWebhook error:', error);
    return Response.json({ error: error.message }, { status: 500 });
  }
});

async function deduplicateContact(base44, phone) {
  try {
    const normalizedPhone = phone.replace(/[\s\-\+]/g, '');
    const intlPhone = normalizedPhone.startsWith('972') ? normalizedPhone : '972' + normalizedPhone.substring(1);
    const localPhone = normalizedPhone.startsWith('0') ? normalizedPhone : '0' + normalizedPhone.substring(3);
    const [contactsIntl, contactsLocal] = await Promise.all([base44.asServiceRole.entities.Contact.filter({ phone: intlPhone }), base44.asServiceRole.entities.Contact.filter({ phone: localPhone })]);
    const allMap = new Map(); [...contactsIntl, ...contactsLocal].forEach(c => allMap.set(c.id, c)); const allContacts = Array.from(allMap.values());
    if (allContacts.length <= 1) return;
    allContacts.sort((a, b) => { const aComplete = (a.full_name ? 1 : 0) + (a.email ? 1 : 0) + (a.phone ? 1 : 0); const bComplete = (b.full_name ? 1 : 0) + (b.email ? 1 : 0) + (b.phone ? 1 : 0); if (bComplete !== aComplete) return bComplete - aComplete; return new Date(b.created_date) - new Date(a.created_date); });
    for (let i = 1; i < allContacts.length; i++) { await base44.asServiceRole.entities.Contact.delete(allContacts[i].id); }
  } catch (dedupErr) {}
}

async function updateSrWithTimeline(base44, sr, data, description) {
  await base44.asServiceRole.entities.ServiceRequest.update(sr.id, data);
  try {
    await base44.asServiceRole.entities.ServiceRequestTimeline.create({
      service_request_id: sr.id,
      event_type: (data.status && data.status !== sr.status) ? 'status_change' : 'step_change',
      description,
      old_value: sr.current_step || sr.status || '',
      new_value: data.current_step || data.status || '',
    });
  } catch (_) {}
}