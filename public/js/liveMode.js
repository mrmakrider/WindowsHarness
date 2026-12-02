/**
 * Live Mode: Hands-Free Voice Pair-Programming Client
 * Ported from upstream AndroidHarness #22 (LiveModeSession.kt / LiveListener.kt)
 */

(function () {
  const LivePhase = {
    STARTING: 'STARTING',
    LISTENING: 'LISTENING',
    THINKING: 'THINKING',
    SPEAKING: 'SPEAKING',
    PAUSED: 'PAUSED',
  };

  class LiveModeClient {
    constructor() {
      this.phase = LivePhase.PAUSED;
      this.accessLevel = 'READ';
      this.conversation = []; // [{ user: string, assistant: string }]
      this.recognition = null;
      this.isRecognizing = false;
      this.synth = window.speechSynthesis || null;
      this.currentUtterance = null;
      this.speakReplies = true;
      this.dom = {};
    }

    init() {
      this.dom = {
        overlay: document.getElementById('liveModeOverlay'),
        triggerBtn: document.getElementById('btnOpenLiveMode'),
        closeBtn: document.getElementById('btnCloseLiveMode'),
        orb: document.getElementById('liveVoiceOrb'),
        phaseBadge: document.getElementById('livePhaseBadge'),
        partialText: document.getElementById('livePartialText'),
        transcriptContainer: document.getElementById('liveTranscriptContainer'),
        accessSelect: document.getElementById('liveAccessSelect'),
        speakCheck: document.getElementById('liveSpeakRepliesCheck'),
        pauseBtn: document.getElementById('livePauseBtn'),
        handoffBtn: document.getElementById('liveHandoffBtn'),
      };

      if (!this.dom.overlay || !this.dom.triggerBtn) return;

      this.dom.triggerBtn.addEventListener('click', () => this.open());
      this.dom.closeBtn.addEventListener('click', () => this.close());
      if (window.ModalManager) {
        window.ModalManager.registerModal('liveModeOverlay', () => this.close());
      }
      this.dom.orb.addEventListener('click', () => this.handleOrbClick());
      this.dom.pauseBtn.addEventListener('click', () => this.togglePause());
      this.dom.handoffBtn.addEventListener('click', () => this.handoffPlanToAgent());

      if (this.dom.accessSelect) {
        this.dom.accessSelect.addEventListener('change', e => {
          this.accessLevel = e.target.value;
        });
      }

      if (this.dom.speakCheck) {
        this.dom.speakCheck.addEventListener('change', e => {
          this.speakReplies = e.target.checked;
          if (!this.speakReplies && this.synth) {
            this.synth.cancel();
            if (this.phase === LivePhase.SPEAKING) {
              this.setPhase(LivePhase.LISTENING);
            }
          }
        });
      }

      this.initSpeechRecognition();
    }

    initSpeechRecognition() {
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        if (this.dom.partialText) {
          this.dom.partialText.textContent =
            'Web Speech Recognition not supported in this browser. Please use Chrome or Edge.';
        }
        return;
      }

      try {
        this.recognition = new SpeechRec();
        this.recognition.continuous = true;
        this.recognition.interimResults = true;
        this.recognition.lang = 'en-US';

        this.recognition.onstart = () => {
          this.isRecognizing = true;
          if (this.phase === LivePhase.STARTING || this.phase === LivePhase.PAUSED) {
            this.setPhase(LivePhase.LISTENING);
          }
        };

        this.recognition.onresult = event => {
          let interim = '';
          let finalUtterance = '';

          for (let i = event.resultIndex; i < event.results.length; ++i) {
            const transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalUtterance += transcript;
            } else {
              interim += transcript;
            }
          }

          if (this.dom.partialText) {
            this.dom.partialText.textContent = interim || finalUtterance || 'Listening…';
          }

          if (finalUtterance.trim() && this.phase === LivePhase.LISTENING) {
            this.handleUserUtterance(finalUtterance.trim());
          }
        };

        this.recognition.onerror = event => {
          if (event.error === 'no-speech') return;
        };

        this.recognition.onend = () => {
          this.isRecognizing = false;
          if (this.phase === LivePhase.LISTENING) {
            try {
              this.recognition.start();
            } catch {}
          }
        };
      } catch (e) {}
    }

    open() {
      if (!this.dom.overlay) return;
      this.dom.overlay.classList.remove('hidden');
      this.conversation = [];
      this.renderTranscript();
      this.startListening();
    }

    close() {
      this.stopListening();
      if (this.synth) this.synth.cancel();
      this.setPhase(LivePhase.PAUSED);

      if (this.dom.overlay) {
        this.dom.overlay.classList.add('hidden');
      }

      // If exchanges occurred, save transcript card into chat
      if (this.conversation.length > 0) {
        this.saveTranscriptToChat();
      }
    }

    setPhase(phase) {
      this.phase = phase;
      if (this.dom.phaseBadge) {
        this.dom.phaseBadge.textContent = phase;
      }

      if (this.dom.orb) {
        this.dom.orb.className = `live-voice-orb ${phase.toLowerCase()}`;
      }

      if (this.dom.pauseBtn) {
        this.dom.pauseBtn.textContent = phase === LivePhase.PAUSED ? 'Resume' : 'Pause';
      }

      if (phase === LivePhase.LISTENING && this.dom.partialText) {
        this.dom.partialText.textContent = 'Listening… speak freely';
      }
    }

    startListening() {
      if (this.synth) this.synth.cancel();
      this.setPhase(LivePhase.LISTENING);
      if (this.recognition && !this.isRecognizing) {
        try {
          this.recognition.start();
        } catch {}
      }
    }

    stopListening() {
      if (this.recognition && this.isRecognizing) {
        try {
          this.recognition.stop();
        } catch {}
      }
      this.isRecognizing = false;
    }

    handleOrbClick() {
      if (this.phase === LivePhase.SPEAKING) {
        // Interrupt TTS and return immediately to listening
        if (this.synth) this.synth.cancel();
        this.startListening();
      } else if (this.phase === LivePhase.LISTENING) {
        this.togglePause();
      } else if (this.phase === LivePhase.PAUSED) {
        this.startListening();
      }
    }

    togglePause() {
      if (this.phase === LivePhase.PAUSED) {
        this.startListening();
      } else {
        this.stopListening();
        if (this.synth) this.synth.cancel();
        this.setPhase(LivePhase.PAUSED);
        if (this.dom.partialText) {
          this.dom.partialText.textContent = 'Voice loop paused. Tap orb to resume.';
        }
      }
    }

    async handleUserUtterance(text) {
      this.stopListening();
      this.setPhase(LivePhase.THINKING);

      if (this.dom.partialText) {
        this.dom.partialText.textContent = `Processing: "${text}"…`;
      }

      try {
        const res = await fetch('/api/live/turn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            conversation: this.conversation,
            accessLevel: this.accessLevel,
          }),
        });
        const data = await res.json();

        if (data.error) {
          this.recordTurn(text, `Error: ${data.error}`);
          this.speakReply(`I encountered an issue: ${data.error}`);
          return;
        }

        const reply = data.reply || "I didn't catch that. Could you repeat?";
        this.recordTurn(text, reply);

        // Check if model called start_task tool handoff
        if (data.handoff && data.handoff.brief) {
          this.speakReply('Preparing actionable plan and handing off to the coding agent.');
          setTimeout(() => {
            this.executeHandoff(data.handoff.brief);
          }, 1500);
          return;
        }

        if (this.speakReplies) {
          this.speakReply(reply);
        } else {
          this.startListening();
        }
      } catch (err) {
        this.recordTurn(text, `Network Error: ${err.message}`);
        this.speakReply('Connection interrupted.');
      }
    }

    speakReply(text) {
      if (!this.synth || !this.speakReplies) {
        this.startListening();
        return;
      }

      this.setPhase(LivePhase.SPEAKING);
      if (this.dom.partialText) {
        this.dom.partialText.textContent = text;
      }

      // Strip markdown symbols for clean speech output
      const cleanText = text
        .replace(/[*_#`[\]()]/g, '')
        .replace(/https?:\/\/\S+/g, 'link')
        .trim();

      const utter = new SpeechSynthesisUtterance(cleanText);
      utter.rate = 1.05;
      utter.onend = () => {
        if (this.phase === LivePhase.SPEAKING) {
          this.startListening();
        }
      };
      utter.onerror = () => {
        if (this.phase === LivePhase.SPEAKING) {
          this.startListening();
        }
      };

      this.currentUtterance = utter;
      this.synth.speak(utter);
    }

    recordTurn(userText, assistantText) {
      this.conversation.push({ user: userText, assistant: assistantText });
      this.renderTranscript();
    }

    renderTranscript() {
      const container = this.dom.transcriptContainer;
      if (!container) return;

      if (this.conversation.length === 0) {
        container.innerHTML = `<div class="live-transcript-empty">Your voice exchanges will appear here in real time.</div>`;
        return;
      }

      container.innerHTML = this.conversation
        .map(
          ex => `
        <div class="live-transcript-row user">
          <span class="live-author">You:</span>
          <span class="live-transcript-text">${escapeHtml(ex.user)}</span>
        </div>
        <div class="live-transcript-row assistant">
          <span class="live-author">Agent:</span>
          <span class="live-transcript-text">${escapeHtml(ex.assistant)}</span>
        </div>
      `,
        )
        .join('');

      container.scrollTop = container.scrollHeight;
    }

    saveTranscriptToChat() {
      let transcriptMd = `<live_mode_conversation>\n`;
      transcriptMd += `<!-- Recorded via Live Voice Mode (${this.accessLevel} mode) -->\n\n`;
      for (const ex of this.conversation) {
        transcriptMd += `User: ${ex.user}\n\n`;
        transcriptMd += `Assistant: ${ex.assistant}\n\n`;
      }
      transcriptMd += `</live_mode_conversation>`;

      if (typeof appendAssistantNotification === 'function') {
        appendAssistantNotification(
          `🎙️ **Live Voice Session Saved** (${this.conversation.length} exchange${this.conversation.length === 1 ? '' : 's'}):\n\n${transcriptMd}`,
        );
      }
    }

    handoffPlanToAgent() {
      if (this.conversation.length === 0) {
        if (typeof showToast === 'function') showToast('No conversation to handoff yet.', 'warning');
        return;
      }

      const summary = this.conversation.map(c => `User: ${c.user}\nAgent: ${c.assistant}`).join('\n\n');
      const brief = `Please execute the plan discussed during our voice pair-programming session:\n\n${summary}`;
      this.executeHandoff(brief);
    }

    executeHandoff(briefText) {
      this.close();
      const input = document.getElementById('composerInput');
      if (input) {
        input.value = briefText;
        input.dispatchEvent(new Event('input'));
        input.focus();
        if (typeof showToast === 'function') {
          showToast('Plan transferred to agent composer. Review and press Send.', 'success');
        }
      }
    }
  }

  // Initialize client on DOM load
  document.addEventListener('DOMContentLoaded', () => {
    window.liveModeClient = new LiveModeClient();
    window.liveModeClient.init();
  });
})();
