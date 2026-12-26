"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  MessageCircle, X, Send, Mic, MicOff, RefreshCw, Volume2, VolumeX, ShieldCheck,
} from "lucide-react";
import { ProviderCredit } from "@/components/branding/ProviderCredit";
import { DEFAULT_WIDGET_GREETING, resolveWidgetGreeting } from "@/lib/widget/greeting";
import { Button } from "@/components/ui/button";
import { useAnonVoice } from "@/hooks/useAnonVoice";
import { generateBrandingCSS } from "@/lib/branding/css-generator";
import { cornerStyle } from "@/lib/branding/widget-position";
import type { CanonicalBranding, CanonicalFeatures, SuggestedAction } from "@/lib/schemas/tenant-config.canonical";
import { getSpeechRecognition, type SpeechRecognitionInstance, type SpeechRecognitionResultEvent } from "@/types/voice-parser";
import { formatPhoneForSpeech } from "@/lib/voice/phone-speech";
import "./widget.css";

interface WidgetConfig {
  logo?: string;
  logoUrl?: string;
  brandName?: string;
  primaryColor?: string;
  aiName?: string;
  greeting?: string;
  peekText?: string;
  syncBadgeText?: string;
  businessContext?: string;
  ownerName?: string;
  phone?: string;
  whatsappMessageTemplate?: string;
  allowedDomains?: string[];
  headerImage?: string;
}

const defaultConfig: WidgetConfig = {
  primaryColor: "#0097b2",
  aiName: "Assistant",
  greeting: DEFAULT_WIDGET_GREETING,
  peekText: "Have a question? We're here to help.",
  syncBadgeText: "VIP BOOKING SECURED • SYNCED TO SANCTUARY",
  phone: "27760330046",
  whatsappMessageTemplate: "Hello {title} {lastName}, your bespoke {treatment} ({price}) at {brandName} is confirmed for {time}. We have your {refreshment} ready for your arrival. See you in the sanctuary!",
};

interface WidgetMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  timestamp: number;
  action?: {
    type: 'APPLY_BRANDING_THEME';
    payload: Record<string, unknown>;
  };
}

interface ChatWidgetProps {
  tenantId: string;
  branding?: CanonicalBranding | null;
  widgetPosition?: CanonicalBranding['widgetPosition'];
  /**
   * Dynamic quick-action pills rendered above the chat input while the
   * conversation is empty. Sourced from tenants.widget_config.suggestedActions.
   */
  suggestedActions?: SuggestedAction[];
  /**
   * Tenant-configured greeting shown when the widget first opens or when the
   * conversation is reset. Falls back to the built-in default when empty.
   */
  greeting?: string;
  /**
   * Tenant-configured teaser copy shown in the minimized widget's peek popup.
   * Sourced from tenants.widget_config.peekMessage. Falls back to the built-in
   * neutral default when unset or blank.
   */
  peekMessage?: string;
  /**
   * Tenant-configured call-to-action label on the peek popup. Sourced from
   * tenants.widget_config.peekCta. Falls back to "Chat with us →" when unset
   * or blank.
   */
  peekCta?: string;
  /**
   * When the peek teaser appears, in ms (widget_config.peekDelayMs). Default 3000.
   */
  peekDelayMs?: number;
  /**
   * How long the teaser stays if ignored, in ms (widget_config.peekDurationMs);
   * 0 or unset = it stays until dismissed.
   */
  peekDurationMs?: number;
  /**
   * Studio preview mode. Renders the chat window as a contained, always-open
   * surface (no consent gate, no floating bubble), suppresses realtime
   * presence/voice channels, and seeds a static sample conversation so the
   * canvas reflects branding without any network or WebSocket traffic.
   */
  preview?: boolean;
  /**
   * Live, unsaved Studio overrides surfaced to the test-drive preview so the
   * AI answers with the current, on-screen brand/vibe. Consumed only in preview.
   */
  liveDraft?: {
    brandName?: string;
    personaMode?: string;
    systemPrompt?: string;
  };
  /**
   * When false, the microphone button is hidden from the widget footer. This
   * mirrors the reseller-controlled `features.voiceFeaturesEnabled` flag so a
   * client's chat widget can ship without voice input.
   */
  voiceFeaturesEnabled?: boolean;
  /**
   * Feature flags controlling widget capabilities. Sourced from
   * tenants.widget_config.features.
   */
  features?: Partial<CanonicalFeatures>;
  /**
   * Name shown in the "Powered by" line under the chat, or null for none.
   * Set by the widget page from the account's plan (see widget-badge.ts).
   */
  poweredBy?: string | null;
}

/** What the widget chat route answers (see /api/widget/chat/process). */
interface WidgetChatReply {
  mode?: 'chat' | 'lead_form';
  conversationId?: string | null;
  response?: string;
  summary?: string;
  actionType?: string;
  payload?: Record<string, unknown> & { branding?: unknown };
  lead?: { id?: string } | null;
}

const ChatWidget = ({
  tenantId,
  branding,
  widgetPosition,
  preview = false,
  liveDraft,
  voiceFeaturesEnabled = true,
  suggestedActions = [],
  greeting,
  peekMessage,
  peekCta,
  peekDelayMs,
  peekDurationMs,
  features,
  poweredBy = null,
}: ChatWidgetProps) => {
  const effectiveVoiceFeaturesEnabled = features?.voiceFeaturesEnabled ?? voiceFeaturesEnabled;
  const speakGreeting = features?.speakGreeting ?? true;
  const [config] = useState<WidgetConfig>(defaultConfig);
  const [isOpen, setIsOpen] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [hasConsent, setHasConsent] = useState(() => {
    if (preview) return true;
    try {
      return typeof window !== 'undefined' && localStorage.getItem("ovgweb_ai_consent") === "true";
    } catch {
      return false;
    }
  });
  const [showPeek, setShowPeek] = useState(false);
  const [showSyncBadge, setShowSyncBadge] = useState(false);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(() => {
    if (preview) return true;
    try {
      return typeof window !== 'undefined' && localStorage.getItem("ovgweb_voice_mute") !== "true";
    } catch {
      return true;
    }
  });
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [mounted, setMounted] = useState(false);

  function isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  }

  // The conversation thread id is issued by the server on the visitor's first
  // turn (/api/widget/chat/process), which counts turns and conversations for
  // the account's usage. Until then there is none, and nothing is polled.
  const conversationStorageKey = `ovgweb_conversation_${tenantId}`;
  const [conversationId, setConversationIdState] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      const stored = sessionStorage.getItem(conversationStorageKey);
      if (stored && isUuid(stored)) return stored;
    } catch {
      /* no-op */
    }
    return '';
  });
  const adoptConversationId = useCallback((id: string | null | undefined) => {
    if (!id || !isUuid(id)) return;
    setConversationIdState(id);
    try {
      sessionStorage.setItem(conversationStorageKey, id);
    } catch {
      /* no-op */
    }
  }, [conversationStorageKey]);

  // ── Usage caps ──────────────────────────────────────────────────────
  // lead_form: the account has no conversations left, so the widget shows a
  // short contact form in place of the chat. voiceOff: no voice time left,
  // so the microphone is hidden and replies are not spoken.
  const [leadFormOpen, setLeadFormOpen] = useState(false);
  const [leadForm, setLeadForm] = useState({ name: '', phone: '', message: '' });
  const [leadFormState, setLeadFormState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [leadFormError, setLeadFormError] = useState('');
  const [voiceOff, setVoiceOff] = useState(false);

  const [muteState, setMuteState] = useState<{
    isAiMuted: boolean;
    isHumanTakingOver: boolean;
    scheduledReenableAt: string | null;
    handoverInitiatedAt: string | null;
  }>({
    isAiMuted: false,
    isHumanTakingOver: false,
    scheduledReenableAt: null,
    handoverInitiatedAt: null,
  });

  const lastServerSinceRef = useRef<string>('');
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isSendingRef = useRef(false);
  // Studio test chat: the thread the server counts this test chat's turns
  // in (issued on the first test message, cleared when it says to start a
  // new one).
  const testThreadIdRef = useRef<string | null>(null);
  const lastSubmitRef = useRef<{ text: string; time: number } | null>(null);
  const optimisticIdsRef = useRef<Set<string>>(new Set());
  const fetchedRef = useRef(false);
  // ── Cognitive Memory (relational recognition) state ─────────────
  // Fetched from the client-safe /api/client/memories endpoint so the widget
  // can surface a subtle "Recognized User" pill when the concierge has prior
  // relational memory (client_name / company_name / preferences) about the
  // visitor. Never blocks the chat; degrades silently to no indicator.
  const [clientMemories, setClientMemories] = useState<Record<string, string>>({});
  const [hasClientMemory, setHasClientMemory] = useState(false);

  // ── Preview test-drive voice state (only used when `preview` is true) ──
  const previewRecognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const [previewRecording, setPreviewRecording] = useState(false);
  const [previewInterim, setPreviewInterim] = useState("");

  const greetedRef = useRef(false);

  // ── Brand Identity (strict precedence, no hardcoded leak) ──────────
  // 1. branding prop (canonical studio config)
  // 2. Generic placeholder otherwise. The widget is white-label: it never
  //    falls back to a platform or provider brand.
  const displayBrandName = branding?.brandName || "AI Assistant";
  const displayLogoUrl = branding?.logoUrl ?? null;
  // Launcher orb logo fallback: when the tenant logo cannot load inside the
  // 56px bubble, fall back to the default concierge icon. The failed flag is
  // stored together with the URL it applies to and reset during render when
  // the resolved URL changes (React's derived-state reset pattern — no effect,
  // no cascading render), so a fixed logo URL recovers without a remount.
  const [bubbleLogo, setBubbleLogo] = useState({ url: displayLogoUrl, failed: false });
  if (bubbleLogo.url !== displayLogoUrl) {
    setBubbleLogo({ url: displayLogoUrl, failed: false });
  }
  const chatHistoryKey = `ovgweb_chat_messages_${tenantId}`;
  const previewRef = useRef(preview);

  const [messages, setMessages] = useState<WidgetMessage[]>(() => {
    const effectiveGreeting = resolveWidgetGreeting(greeting);
    if (preview) {
      const now = Date.now();
      return [
        { id: "preview-1", role: "assistant", text: effectiveGreeting, timestamp: now },
        { id: "preview-2", role: "user", text: "Can you tell me about your services?", timestamp: now + 1 },
        { id: "preview-3", role: "assistant", text: "Absolutely — we tailor AI-powered solutions to help your business grow smarter. What are you working on?", timestamp: now + 2 },
      ];
    }
    if (typeof window === 'undefined') {
      const initialGreeting: WidgetMessage = {
        id: Date.now().toString(),
        role: "assistant",
        text: effectiveGreeting,
        timestamp: Date.now(),
      };
      return [initialGreeting];
    }
    try {
      const saved = JSON.parse(localStorage.getItem(chatHistoryKey) || "[]");
      if (saved.length === 0) {
        const initialGreeting: WidgetMessage = {
          id: Date.now().toString(),
          role: "assistant",
          text: effectiveGreeting,
          timestamp: Date.now(),
        };
        localStorage.setItem(chatHistoryKey, JSON.stringify([initialGreeting]));
        return [initialGreeting];
      }
      return saved as WidgetMessage[];
    } catch {
      const initialGreeting: WidgetMessage = {
        id: Date.now().toString(),
        role: "assistant",
        text: effectiveGreeting,
        timestamp: Date.now(),
      };
      localStorage.setItem(chatHistoryKey, JSON.stringify([initialGreeting]));
      return [initialGreeting];
    }
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const isPlayingRef = useRef(false);
  const playTtsRef = useRef<((text: string) => Promise<void>) | null>(null);
  const speakPreviewRef = useRef<((text: string) => Promise<void>) | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const ttsGenerationRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  const teardownTtsAudio = useCallback(async () => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    const audio = audioRef.current;
    if (audio) {
      audio.onplay = null;
      audio.onpause = null;
      audio.onstalled = null;
      audio.oncanplay = null;
      audio.onwaiting = null;
      audio.onended = null;
      audio.onerror = null;
      const wasPlaying = !audio.paused;
      audio.pause();
      if (wasPlaying) {
        await new Promise(r => setTimeout(r, 50));
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      audio.src = '';
      audio.load();
    } else if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    isPlayingRef.current = false;
  }, []);

  // ── Generic TTS playback (shared by greeting + response paths) ──
  const playTts = useCallback(async (text: string) => {
    if (voiceOff) return;
    if (!text.trim() || !voiceEnabled) {
      console.warn('[ChatWidget-TTS] Skipped: empty text or voice muted', { textLen: text.trim().length, voiceEnabled });
      return;
    }
    const generation = ++ttsGenerationRef.current;
    await teardownTtsAudio();
    // Phone numbers are reformatted for the TTS engine ONLY — e.g. "27760330046"
    // → "277 603 300 46" so the engine reads it digit-block-by-digit-block instead
    // of one huge number. The on-screen chat bubble keeps the clean, canonical
    // format the AI produced; this spacing is never rendered visually.
    const speechText = formatPhoneForSpeech(text.trim());
    try {
      console.log('[ChatWidget-TTS] Fetching speech for:', speechText.substring(0, 60));
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      // tenantId lets /api/ai/speech admit an anonymous visitor (active
      // tenant + rate limit); a signed-in console user is admitted by session.
      const ttsResponse = await fetch('/api/ai/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: speechText, voice: 'hannah', tenantId }),
        signal: controller.signal,
      });
      if (generation !== ttsGenerationRef.current) {
        console.log('[ChatWidget-TTS] Superseded by newer request — discarding result');
        return;
      }
      console.log('[ChatWidget-TTS] Speech response status:', ttsResponse.status);
      if (!ttsResponse.ok) {
        const errorBody = (await ttsResponse.json().catch(() => null)) as { mode?: string } | null;
        if (errorBody?.mode === 'voice_off') {
          setVoiceOff(true);
          return;
        }
        console.error('[ChatWidget-TTS] Speech API error:', ttsResponse.status, ttsResponse.statusText);
        return;
      }
      const audioBlob = await ttsResponse.blob();
      if (generation !== ttsGenerationRef.current) {
        console.log('[ChatWidget-TTS] Superseded during blob read — discarding result');
        URL.revokeObjectURL(URL.createObjectURL(audioBlob));
        return;
      }
      console.log('[ChatWidget-TTS] Audio blob size:', audioBlob.size, 'type:', audioBlob.type);
      const audioUrl = URL.createObjectURL(audioBlob);
      audioUrlRef.current = audioUrl;
      const audio = audioRef.current;
      if (!audio) {
        console.warn('[ChatWidget-TTS] No audio element in DOM — cannot play');
        URL.revokeObjectURL(audioUrl);
        audioUrlRef.current = null;
        return;
      }
      // --- Diagnostic event listeners (read-only investigation) ---
      audio.onplay = () => {
        console.log('[TTS-DIAG] Audio started playing');
        isPlayingRef.current = true;
      };
      audio.onpause = () => {
        console.log('[TTS-DIAG] Audio paused unexpectedly');
        isPlayingRef.current = false;
      };
      audio.onstalled = () => console.warn('[TTS-DIAG] Audio stalled (buffering issue)');
      audio.oncanplay = () => console.log('[TTS-DIAG] Audio can play');
      audio.onwaiting = () => console.warn('[TTS-DIAG] Audio waiting (buffering)');
      audio.onended = () => {
        isPlayingRef.current = false;
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) {
          audioUrlRef.current = null;
        }
      };
      audio.onerror = () => {
        console.error('[ChatWidget-TTS] Audio element error');
        isPlayingRef.current = false;
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) {
          audioUrlRef.current = null;
        }
      };
      audio.src = audioUrl;
      audio.load();
      console.log('[TTS-DIAG] Pre-play state:', {
        muted: audio.muted,
        volume: audio.volume,
        readyState: audio.readyState,
        networkState: audio.networkState,
        currentTime: audio.currentTime,
        duration: audio.duration,
      });
      console.log('[ChatWidget-TTS] Attempting audio.play()...');
      await audio.play();
      console.log('[ChatWidget-TTS] audio.play() succeeded');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        console.log('[ChatWidget-TTS] Fetch aborted by newer request');
        return;
      }
      const errMsg = err instanceof Error ? err.name : String(err);
      if (errMsg === 'NotAllowedError') {
        console.warn('[ChatWidget-TTS] Autoplay blocked — user interaction required');
      } else {
        console.error('[ChatWidget-TTS] Playback failed:', err);
      }
    }
  }, [voiceEnabled, voiceOff, teardownTtsAudio, tenantId]);

  useEffect(() => { playTtsRef.current = playTts; }, [playTts]);

  // A spoken message goes through the same chat route as a typed one, so it
  // is counted and capped the same way. sendMessageDirect is defined further
  // down, so the voice hook reaches it through this ref.
  const sendMessageRef = useRef<((text: string) => Promise<void>) | null>(null);
  const handleVoiceTranscript = useCallback((text: string) => {
    const cleanText = text.trim();
    if (!cleanText) return;
    void sendMessageRef.current?.(cleanText);
  }, []);

  const handleVoiceOff = useCallback(() => {
    setVoiceOff(true);
  }, []);

  const handleVoiceError = useCallback((errorMsg: string) => {
    console.error('[ChatWidget] Voice error:', errorMsg);
    setIsTyping(false);
  }, []);

  const {
    isRecording,
    startListening,
    stopListeningAndProcess,
    abortRecording,
    interimTranscript,
    transcript,
  } = useAnonVoice({
    tenantId: preview ? "" : tenantId,
    brandName: branding?.brandName,
    onTranscript: handleVoiceTranscript,
    onVoiceOff: handleVoiceOff,
    onError: handleVoiceError,
  });

  const openWhatsApp = useCallback((phone: string, message: string) => {
    const cleanPhone = phone.replace(/\D/g, "");
    const url = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
    window.open(url, "_blank");
  }, []);

  const resetChat = useCallback(() => {
    const effectiveGreeting = resolveWidgetGreeting(greeting);
    const initialGreeting: WidgetMessage = {
      id: Date.now().toString(),
      role: "assistant",
      text: effectiveGreeting,
      timestamp: Date.now(),
    };
    setMessages([initialGreeting]);
    localStorage.setItem(chatHistoryKey, JSON.stringify([initialGreeting]));
    // Sever link to old server-side conversation so refresh cannot
    // resynchronize stale history back into the UI. The next message starts
    // a new thread, whose id the server issues.
    try {
      sessionStorage.removeItem(conversationStorageKey);
    } catch {
      /* no-op */
    }
    setConversationIdState('');
    lastServerSinceRef.current = '';
    setShowResetConfirm(false);
  }, [greeting, chatHistoryKey, conversationStorageKey]);

  const handleAcceptConsent = useCallback(() => {
    setHasConsent(true);
    setShowConsent(false);
    localStorage.setItem("ovgweb_ai_consent", "true");
    const effectiveGreeting = resolveWidgetGreeting(greeting);
    const welcome: WidgetMessage = {
      id: Date.now().toString(),
      role: "assistant",
      text: effectiveGreeting,
      timestamp: Date.now(),
    };
    setMessages([welcome]);
    if (speakGreeting && voiceEnabled) {
      void playTts(effectiveGreeting);
    }
  }, [greeting, speakGreeting, voiceEnabled, playTts]);

  const handleOpenChat = useCallback(() => {
    setShowPeek(false);
    if (!hasConsent) {
      setShowConsent(true);
    } else {
      setIsOpen(true);
      // Voice greeting for returning users with existing chat history.
      // The auto-greet effect (requires messages.length === 0) won't fire here,
      // so we explicitly trigger TTS once per session.
      if (!greetedRef.current && speakGreeting && voiceEnabled) {
        greetedRef.current = true;
        const effectiveGreeting = resolveWidgetGreeting(greeting);
        if (effectiveGreeting.trim()) {
          console.log('[ChatWidget] Playing returning-visitor voice greeting');
          void playTts(effectiveGreeting.trim());
        }
      }
    }
  }, [hasConsent, speakGreeting, voiceEnabled, greeting, playTts]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const effectiveGreeting = resolveWidgetGreeting(greeting);
    const id = setTimeout(() => {
      setMessages(prev => {
        const next = [...prev];
        const firstAssistant = next.find(m => m.role === "assistant");
        if (firstAssistant && firstAssistant.text !== effectiveGreeting) {
          firstAssistant.text = effectiveGreeting;
          localStorage.setItem(chatHistoryKey, JSON.stringify(next));
        }
        return next;
      });
    }, 0);
    return () => clearTimeout(id);
  }, [greeting, chatHistoryKey]);

  const refreshConfiguration = useCallback(async () => {
    if (preview) return;
    try {
      const response = await fetch(`/api/tenants/${tenantId}`);
      if (!response.ok) return;
      const _data = await response.json();
      console.log('[ChatWidget] Configuration refreshed');
    } catch (e) {
      console.error('[ChatWidget] Refresh failed:', e);
    }
  }, [tenantId, preview]);

  // ── Preview test-drive TTS (client surface, mirrors useZeederVoice) ──
  const speakPreview = useCallback(async (text: string) => {
    if (!text.trim()) return;
    const generation = ++ttsGenerationRef.current;
    await teardownTtsAudio();
    // Phone numbers are reformatted for the TTS engine ONLY (mirrors playTts) so
    // the preview test-drive reads digit runs block-by-block. The rendered chat
    // bubble keeps the clean format; this spacing is never shown visually.
    const speechText = formatPhoneForSpeech(text.trim());
    try {
      console.log('[ChatWidget-TTS] Fetching speech for (preview):', speechText.substring(0, 60));
      const controller = new AbortController();
      ttsAbortRef.current = controller;
      const ttsResponse = await fetch('/api/ai/speech', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: speechText, voice: 'hannah' }),
        signal: controller.signal,
      });
      if (generation !== ttsGenerationRef.current) {
        console.log('[ChatWidget-TTS] Superseded by newer request — discarding result (preview)');
        return;
      }
      if (!ttsResponse.ok) {
        console.error('[ChatWidget-TTS] Speech API error (preview):', ttsResponse.status, ttsResponse.statusText);
        return;
      }
      const audioBlob = await ttsResponse.blob();
      if (generation !== ttsGenerationRef.current) {
        console.log('[ChatWidget-TTS] Superseded during blob read — discarding result (preview)');
        URL.revokeObjectURL(URL.createObjectURL(audioBlob));
        return;
      }
      const audioUrl = URL.createObjectURL(audioBlob);
      audioUrlRef.current = audioUrl;
      const audio = audioRef.current;
      if (!audio) {
        console.warn('[ChatWidget-TTS] No audio element in DOM — cannot play preview');
        URL.revokeObjectURL(audioUrl);
        audioUrlRef.current = null;
        return;
      }
      // --- Diagnostic event listeners (read-only investigation) ---
      audio.onplay = () => {
        console.log('[TTS-DIAG] Audio started playing');
        isPlayingRef.current = true;
      };
      audio.onpause = () => {
        console.log('[TTS-DIAG] Audio paused unexpectedly');
        isPlayingRef.current = false;
      };
      audio.onstalled = () => console.warn('[TTS-DIAG] Audio stalled (buffering issue)');
      audio.oncanplay = () => console.log('[TTS-DIAG] Audio can play');
      audio.onwaiting = () => console.warn('[TTS-DIAG] Audio waiting (buffering)');
      audio.onended = () => {
        isPlayingRef.current = false;
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) {
          audioUrlRef.current = null;
        }
      };
      audio.onerror = () => {
        console.error('[ChatWidget-TTS] Audio element error (preview)');
        isPlayingRef.current = false;
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) {
          audioUrlRef.current = null;
        }
      };
      audio.src = audioUrl;
      audio.load();
      console.log('[TTS-DIAG] Pre-play state:', {
        muted: audio.muted,
        volume: audio.volume,
        readyState: audio.readyState,
        networkState: audio.networkState,
        currentTime: audio.currentTime,
        duration: audio.duration,
      });
      await audio.play();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        console.log('[ChatWidget-TTS] Fetch aborted by newer request (preview)');
        return;
      }
      const errMsg = err instanceof Error ? err.name : String(err);
      if (errMsg === 'NotAllowedError') {
        console.warn('[ChatWidget-TTS] Autoplay blocked — user interaction required (preview)');
      } else {
        console.error('[ChatWidget-TTS] Playback failed (preview):', err);
      }
    }
  }, [teardownTtsAudio]);

  useEffect(() => { speakPreviewRef.current = speakPreview; }, [speakPreview]);

  const sendMessageDirect = useCallback(async (userInputText: string) => {
    if (!userInputText.trim()) return;

    // Re-entrancy / rapid double-submit guard
    const now = Date.now();
    if (isSendingRef.current) return;
    const last = lastSubmitRef.current;
    if (last && last.text === userInputText && now - last.time < 1000) {
      return;
    }

    isSendingRef.current = true;
    lastSubmitRef.current = { text: userInputText, time: now };

    const userMsg: WidgetMessage = {
      id: Date.now().toString(),
      role: "user",
      text: userInputText,
      timestamp: Date.now(),
    };

    const newMsgs = [...messages, userMsg];
    optimisticIdsRef.current.add(userMsg.id);
    setMessages(newMsgs);
    setInput("");
    setIsTyping(true);

    try {
      if (preview) {
        // ── Sandbox test-drive ───────────────────────────────────────────
        // Non-persistent: messages stay in component state only (never
        // localStorage), and the request is tagged testMode so the route skips
        // any conversation/message log writes. Live draft overrides let the AI
        // answer with the current, unsaved brand/vibe. The route counts each
        // test turn against the account like a visitor turn on the live
        // widget. Without a tenantId it uses the tenant the console has open.
        const response = await fetch("/api/client/process-command", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            text: userInputText,
            ...(tenantId ? { tenantId } : {}),
            testThreadId: testThreadIdRef.current,
            testMode: true,
            draftBrandName: liveDraft?.brandName,
            draftVibe: liveDraft?.systemPrompt,
            draftPersona: liveDraft?.personaMode,
            currentPath: "/client/dashboard/studio/branding",
            context: {
              surface: "chat-widget-embed",
              clientMemories,
            },
          }),
        });

        const data = await response.json().catch(() => null);
        if (data && 'testThreadId' in data) {
          testThreadIdRef.current = typeof data.testThreadId === 'string' ? data.testThreadId : null;
        }

        if (!response.ok && !data?.summary) {
          console.error('[ChatWidget-Preview] Request failed:', {
            status: response.status,
            statusText: response.statusText,
            errorData: data,
          });
          throw new Error(`Process failed: ${response.status}`);
        }

        // A refused test turn (no conversations left, chat limit) comes back
        // with a summary that says why; it shows in the test chat like a reply.
        const aiText = data?.response || data?.summary || "I'm here to help.";

        const aiMsg: WidgetMessage = {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          text: aiText,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, aiMsg]);
        if (voiceEnabled) void speakPreview(aiText);
        return;
      }

      localStorage.setItem(chatHistoryKey, JSON.stringify(newMsgs));

      // The server owns the conversation: it issues the thread id on the first
      // turn, reads the history itself, captures a lead when the message
      // carries a phone number, and counts the turn against the account.
      const response = await fetch("/api/widget/chat/process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: userInputText,
          tenantId,
          conversationId: conversationId || null,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => null);
        console.error('[ChatWidget-Main] Request failed:', {
          status: response.status,
          statusText: response.statusText,
          errorData,
        });
        throw new Error(`Process failed: ${response.status}`);
      }

      const data = (await response.json()) as WidgetChatReply;
      adoptConversationId(data.conversationId);

      if (data.mode === 'lead_form') {
        // No conversation left on the account: offer the contact form, with
        // what the visitor just asked carried into its message box.
        setLeadForm((prev) => ({ ...prev, message: prev.message || userInputText }));
        setLeadFormState('idle');
        setLeadFormError('');
        setLeadFormOpen(true);
        return;
      }

      const capturedLead = data.lead?.id ? data.lead : null;

      const aiText = data.response || data.summary || "I'm here to help.";

      const isBrandingTheme = data.actionType === 'SYSTEM_UPDATE_BRANDING';
      const aiMsg: WidgetMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        text: aiText,
        timestamp: Date.now(),
        ...(isBrandingTheme && data.payload
          ? { action: { type: 'APPLY_BRANDING_THEME', payload: data.payload } }
          : {}),
      };

      const finalMsgs = [...newMsgs, aiMsg];
      setMessages(finalMsgs);
      localStorage.setItem(chatHistoryKey, JSON.stringify(finalMsgs));

      if (voiceEnabled) {
        void playTts(aiText);
      }

      // ── Sync badge: only when a verified lead record exists ─────────────
      // The banner is now gated on the server-returned lead id, never on the
      // LLM's payload field. If capture failed or returned no lead, the badge
      // stays hidden so the UI never advertises a booking that isn't real.
      if (capturedLead?.id) {
        console.log("📦 [Jill Capture] Verified booking payload:", capturedLead);
        setShowSyncBadge(true);
        setTimeout(() => setShowSyncBadge(false), 4500);
      }

      if (isBrandingTheme && data.payload?.branding) {
        window.dispatchEvent(new CustomEvent('branding-concierge:apply', {
          detail: { branding: data.payload.branding },
        }));
      }

      if (
        data.actionType === 'SYSTEM_UPDATE_BRANDING' ||
        (data.payload && typeof data.payload === 'object' && 'branding' in data.payload && !isBrandingTheme)
      ) {
        refreshConfiguration();
      }
    } catch (e) {
      console.error("AI Error:", e);
    } finally {
      setIsTyping(false);
      isSendingRef.current = false;
    }
  }, [messages, refreshConfiguration, preview, voiceEnabled, liveDraft, speakPreview, tenantId, clientMemories, chatHistoryKey, conversationId, playTts, adoptConversationId]);

  useEffect(() => { sendMessageRef.current = sendMessageDirect; }, [sendMessageDirect]);

  const submitLeadForm = useCallback(async () => {
    const name = leadForm.name.trim();
    const phone = leadForm.phone.trim();
    if (!name || !phone) {
      setLeadFormError('Please add your name and phone number.');
      return;
    }
    setLeadFormState('sending');
    setLeadFormError('');
    try {
      const res = await fetch('/api/widget/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          name,
          phone,
          message: leadForm.message.trim() || null,
          conversationId: conversationId || null,
        }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setLeadFormState('error');
        setLeadFormError(body?.error ?? 'Your details could not be sent. Please try again.');
        return;
      }
      setLeadFormState('sent');
    } catch {
      setLeadFormState('error');
      setLeadFormError('Your details could not be sent. Please try again.');
    }
  }, [leadForm, tenantId, conversationId]);

  // ── Preview test-drive STT (Web Speech API) ─────────────────────────
  const startPreviewListening = useCallback(() => {
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;
    const recognition = new Ctor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event: SpeechRecognitionResultEvent) => {
      let interim = '';
      let finalText = '';
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) finalText += result.item(0)?.transcript ?? '';
        else interim += result.item(0)?.transcript ?? '';
      }
      setPreviewInterim(interim);
      if (finalText.trim()) {
        setPreviewInterim('');
        void sendMessageDirect(finalText.trim());
      }
    };
    recognition.onerror = () => {
      setPreviewRecording(false);
      setPreviewInterim('');
    };
    recognition.onend = () => {
      setPreviewRecording(false);
      setPreviewInterim('');
    };
    previewRecognitionRef.current = recognition;
    setPreviewRecording(true);
    try {
      recognition.start();
    } catch {
      setPreviewRecording(false);
    }
  }, [sendMessageDirect]);

  const stopPreviewListening = useCallback(() => {
    previewRecognitionRef.current?.stop();
    setPreviewRecording(false);
  }, []);

  // Gate timestamp rendering until after client mount to avoid hydration
  // mismatch from locale/timezone-dependent toLocaleTimeString output.
  // Deferred via a macrotask so setState is not called synchronously within
  // the effect body (avoids the react-hooks/set-state-in-effect lint error).
  useEffect(() => {
    const id = setTimeout(() => setMounted(true), 0);
    return () => clearTimeout(id);
  }, []);

  // Abort any in-flight preview speech recognition when the widget unmounts
  // (e.g. switching viewports or leaving the Studio) to release the mic.
  useEffect(() => {
    return () => {
      previewRecognitionRef.current?.abort();
    };
  }, []);

  // Keep previewRef in sync with the prop without expanding dependency arrays
  // of unrelated effects (avoids "dependency array changed size" warnings).
  useEffect(() => {
    previewRef.current = preview;
  }, [preview]);

  // Auto-greet once when opened with consent and no messages
  useEffect(() => {
    if (isOpen && messages.length === 0 && !greetedRef.current && hasConsent) {
      greetedRef.current = true;
      handleAcceptConsent();
    }
  }, [isOpen, messages.length, hasConsent, handleAcceptConsent]);

  // Auto-scroll (skip in preview — contained canvas, no viewport scroll)
  useEffect(() => {
    if (previewRef.current) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isTyping]);

  // Peek teaser timer: appears after the tenant's delay (default 3 s).
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!isOpen && !showConsent) {
        setShowPeek(true);
      }
    }, peekDelayMs ?? 3000);
    return () => clearTimeout(timer);
  }, [isOpen, showConsent, peekDelayMs]);

  // Ignored, it fades after the tenant's duration (0 or unset: it stays until dismissed).
  const [peekLeaving, setPeekLeaving] = useState(false);
  useEffect(() => {
    if (!showPeek || !(peekDurationMs && peekDurationMs > 0)) return;
    const fade = setTimeout(() => setPeekLeaving(true), peekDurationMs);
    const gone = setTimeout(() => { setShowPeek(false); setPeekLeaving(false); }, peekDurationMs + 400);
    // Cut off mid-fade (closed, opened, unmounted): the next teaser starts visible.
    return () => { clearTimeout(fade); clearTimeout(gone); setPeekLeaving(false); };
  }, [showPeek, peekDurationMs]);

  // Embed sizing: tell the host loader how much space the widget needs so the
  // transparent iframe never blocks more of the host page than necessary.
  // The /widget/embed loader listens for 'ovg-widget-resize' messages.
  // Sizes: open chat or consent gate → full 450x700 frame; teaser/confirm
  // popups (fixed bottom-24 right-6 max-w-[280px]) → 320x320; launcher
  // bubble only (56px + 24px margins) → 80x80. Skipped in studio preview
  // (contained canvas) and when the widget is not actually framed.
  useEffect(() => {
    if (preview) return;
    if (typeof window === "undefined" || window.parent === window) return;

    const size = isOpen || showConsent
      ? { width: "450px", height: "700px" }
      : showPeek || showResetConfirm
        ? { width: "320px", height: "320px" }
        : { width: "80px", height: "80px" };

    window.parent.postMessage(
      { type: "ovg-widget-resize", ...size },
      "*"
    );
  }, [isOpen, showConsent, showPeek, showResetConfirm, preview]);

  // Presence pill visibility: WidgetPresence is a sibling component sharing the
  // launcher corner. It belongs ONLY to the open chat window — while the
  // widget is minimized (orb / teaser / consent) it would peek out from behind
  // the bubble. ChatWidget owns the open state, so it stamps
  // data-ovg-chat-open on <html> and widget.css gates [data-ovg-presence] on
  // that attribute (DOM-attribute sync only, no state changes).
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (!preview && isOpen) {
      root.setAttribute("data-ovg-chat-open", "");
    } else {
      root.removeAttribute("data-ovg-chat-open");
    }
    return () => root.removeAttribute("data-ovg-chat-open");
  }, [isOpen, preview]);

  // Inject branding CSS variables into the document.
  // If this widget ever moves into a Shadow DOM root, update the
  // appendChild target from document.head to that shadow root.
  useEffect(() => {
    const styleId = "zeeder-branding-styles";
    const css = branding ? generateBrandingCSS(branding) : "";

    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;

    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }

    styleEl.textContent = css;
  }, [branding]);

  // Fetch relational client memory (client_name / company_name / preferences)
  // so the header can surface a subtle "Recognized User" indicator. Skipped in
  // Studio preview (no real session) and silent on any failure.
  useEffect(() => {
    if (preview) return;
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/client/memories", { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as {
            memories?: Record<string, string>;
            hasMemory?: boolean;
          };
          if (cancelled) return;
          const memories = data.memories ?? {};
          setClientMemories(memories);
          setHasClientMemory(Boolean(data.hasMemory) || Object.keys(memories).length > 0);
        }
      } catch {
        /* non-fatal: no recognition pill */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preview]);

  // Poll server for new messages and mute state.
  useEffect(() => {
    if (preview) return;
    if (!tenantId || !conversationId) return;

    const poll = async () => {
      try {
        const params = new URLSearchParams({
          tenantId,
          conversationId,
        });
        if (lastServerSinceRef.current) {
          params.set('since', lastServerSinceRef.current);
        }
        const sinceSent = lastServerSinceRef.current || '(none)';
        console.log('[WidgetPoll] poll() fired', {
          since: sinceSent,
          url: `/api/widget/chat/messages?${params.toString()}`,
        });
        const res = await fetch(`/api/widget/chat/messages?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          messages: Array<{ id: string; sender_id: string | null; message: string; role: string; created_at: string }>;
          muteState: {
            isAiMuted: boolean;
            isHumanTakingOver: boolean;
            scheduledReenableAt: string | null;
            handoverInitiatedAt: string | null;
          };
        };
        const lastCreated = data.messages && data.messages.length > 0
          ? data.messages[data.messages.length - 1].created_at
          : null;
        console.log('[WidgetPoll] poll() response', {
          count: data.messages?.length ?? 0,
          lastCreatedAt: lastCreated,
          previousSince: sinceSent,
          newSince: lastServerSinceRef.current,
        });
        if (lastCreated) {
          lastServerSinceRef.current = lastCreated;
        }
        if (data.messages && data.messages.length > 0) {
          setMessages((prev) => {
            const optimistic = optimisticIdsRef.current;
            const deduped = [...prev];

            // Replace optimistic duplicates with their server-persisted counterparts.
            for (const m of data.messages) {
              const matchIndex = deduped.findIndex(
                (dm) =>
                  dm.role === (m.role === 'visitor' ? 'user' : 'assistant') &&
                  dm.text === m.message &&
                  optimistic.has(dm.id),
              );
              if (matchIndex !== -1) {
                optimistic.delete(deduped[matchIndex].id);
                deduped[matchIndex] = {
                  id: m.id,
                  role: (m.role === 'visitor' ? 'user' : 'assistant') as WidgetMessage['role'],
                  text: m.message,
                  timestamp: new Date(m.created_at).getTime(),
                };
                continue;
              }
            }

            const existingIds = new Set(deduped.map((m) => m.id));
            const existingTexts = new Set(deduped.map((m) => `${m.role}:${m.text}`));
            const incoming = data.messages.filter((m) => {
              const textKey = `${m.role === 'visitor' ? 'user' : 'assistant'}:${m.message}`;
              if (existingTexts.has(textKey)) return false;
              return !existingIds.has(m.id);
            });
            if (incoming.length === 0 && deduped.length === prev.length) return prev;
            const next = [
              ...deduped,
              ...incoming.map((m) => ({
                id: m.id,
                role: (m.role === 'visitor' ? 'user' : 'assistant') as WidgetMessage['role'],
                text: m.message,
                timestamp: new Date(m.created_at).getTime(),
              })),
            ];
            localStorage.setItem(chatHistoryKey, JSON.stringify(next));
            return next;
          });
        }
        if (data.muteState) {
          setMuteState(data.muteState);
        }
      } catch {
        /* non-fatal: poll failure */
      }
    };

    const initialTimer = setTimeout(() => {
      if (!fetchedRef.current) {
        fetchedRef.current = true;
        void poll();
      }
    }, 0);

    pollIntervalRef.current = setInterval(poll, 5000);
    return () => {
      clearTimeout(initialTimer);
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [preview, tenantId, conversationId, chatHistoryKey]);

  return (
    <>
      {/* Persistent audio element — kept in the DOM so the browser's audio output pipeline stays active */}
      <audio
        ref={audioRef}
        aria-hidden="true"
        preload="none"
        style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
      />
      {/* ===== PEEK TEASER ===== */}
      <AnimatePresence>
        {!preview && !isOpen && !showConsent && showPeek && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 300, damping: 24 }}
            className={`fixed bottom-24 left-4 right-4 sm:left-auto sm:right-6 z-[9998] max-w-[calc(100vw-2rem)] sm:max-w-[280px] widget-teaser rounded-2xl border bg-gradient-to-br from-gray-900/90 to-gray-800/90 backdrop-blur-xl p-5 shadow-2xl${peekLeaving ? " widget-teaser--leaving" : ""}`}
          >
            <button
              onClick={() => setShowPeek(false)}
              className="absolute top-2 right-2 text-gray-400 hover:text-white transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <p className="text-sm text-white/90 leading-relaxed">
              {peekMessage?.trim() || config.peekText}
            </p>
            <button
              onClick={handleOpenChat}
              className="mt-3 text-sm font-semibold hover:opacity-80 transition-opacity"
              style={{ color: "var(--w-primary, #0097b2)" }}
            >
              {peekCta?.trim() || "Chat with us →"}
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===== RESET CONFIRM POPUP ===== */}
      <AnimatePresence>
        {showResetConfirm && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 300, damping: 24 }}
            className="fixed bottom-24 left-4 right-4 sm:left-auto sm:right-6 z-[10002] max-w-[calc(100vw-2rem)] sm:max-w-[280px] widget-teaser rounded-2xl border bg-gradient-to-br from-gray-900/90 to-gray-800/90 backdrop-blur-xl p-5 shadow-2xl"
          >
            <button
              onClick={() => setShowResetConfirm(false)}
              className="absolute top-2 right-2 text-gray-400 hover:text-white transition-colors"
            >
              <X className="h-3.5 w-3.5" />
            </button>
            <p className="text-sm text-white/90 leading-relaxed">Are you sure you want to reset the chat? This will clear all messages.</p>
            <div className="flex gap-2 mt-3">
              <button
                onClick={() => setShowResetConfirm(false)}
                className="text-sm font-semibold text-gray-400 hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={resetChat}
                className="text-sm font-semibold hover:opacity-80 transition-opacity"
                style={{ color: "var(--w-primary, #0097b2)" }}
              >
                Reset Chat →
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===== CONSENT MODAL ===== */}
      <AnimatePresence>
        {showConsent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[10001] flex items-center justify-center bg-black/60 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: "spring", stiffness: 350, damping: 28 }}
              className="mx-4 w-full max-w-sm rounded-2xl border p-6 shadow-2xl"
              style={{
                background:
                  "var(--w-body-bg, var(--w-body-bg-image, linear-gradient(to bottom, rgba(17,24,39,0.92), rgba(3,7,18,0.96))))",
                backdropFilter: "var(--w-body-backdrop-blur, 0px)",
                WebkitBackdropFilter: "var(--w-body-backdrop-blur, 0px)",
                borderColor: "rgba(255, 255, 255, 0.15)",
              }}
            >
              <div className="flex items-center gap-3 mb-4">
                <div
                  className="h-11 w-11 rounded-full flex items-center justify-center"
                  style={{
                    backgroundColor: "color-mix(in srgb, var(--w-accent, #D4AF37) 22%, transparent)",
                    border: "1px solid color-mix(in srgb, var(--w-accent, #D4AF37) 45%, transparent)",
                  }}
                >
                  <ShieldCheck className="h-5 w-5" style={{ color: "var(--w-accent, #D4AF37)" }} />
                </div>
                <h3 className="text-lg font-bold text-white">Before we chat…</h3>
              </div>

              <p className="text-sm text-gray-100 leading-relaxed mb-2" style={{ color: "rgba(255,255,255,0.88)" }}>
                This AI concierge is powered by artificial intelligence. By continuing you agree to our:
              </p>
              <ul className="text-xs space-y-1 mb-5 ml-4 list-disc" style={{ color: "rgba(255,255,255,0.7)" }}>
                <li>Terms & Conditions</li>
                <li>Privacy Policy</li>
                <li>AI-generated responses disclaimer</li>
              </ul>

              <div className="flex gap-3">
                <Button
                  className="flex-1 font-semibold rounded-full"
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.05)",
                    color: "rgba(255, 255, 255, 0.9)",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                  }}
                  onClick={() => setShowConsent(false)}
                >
                  Decline
                </Button>
                <Button
                  className="flex-1 text-white font-semibold rounded-full"
                  style={{ backgroundColor: "var(--w-primary, #0097b2)" }}
                  onClick={() => {
                    greetedRef.current = true;
                    handleAcceptConsent();
                    // setIsOpen(true) is already handled inside handleAcceptConsent via the auto-greet effect.
                    // Keep explicit call here for immediate visual feedback.
                    setIsOpen(true);
                  }}
                >
                  I Agree ✨
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ===== MAIN CHAT WINDOW ===== */}
      {(preview || isOpen) && (
        <div
          className={
            preview
              ? "relative z-0 widget-body flex flex-col w-full h-full rounded-3xl border-2 overflow-hidden shadow-2xl bg-transparent"
              : "z-[9999] widget-body w-[calc(100vw-1rem)] max-w-[380px] sm:max-w-[420px] rounded-3xl border-2 overflow-hidden shadow-2xl bg-transparent"
          }
          style={{
            borderColor: "var(--w-primary, #0097b2)",
            ...(preview ? {} : cornerStyle(widgetPosition)),
          }}
        >
          {/* Header */}
          <div className="relative widget-header p-5 flex justify-between items-center overflow-hidden">
            {branding?.header?.type === 'image' ? (
              <div className="absolute inset-0 bg-black/10" />
            ) : (
              <div className="absolute inset-0 bg-black/40" />
            )}
            <div className="relative flex items-center gap-3">
              {displayLogoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- Dynamic third-party logo URL; next/image remotePatterns cannot be configured for arbitrary user-provided domains in preview mode.
                 <img
                   src={displayLogoUrl}
                   alt={displayBrandName}
                   width={64}
                   height={64}
                   className="object-contain h-16 w-16"
                 />
              ) : (
                <div className="h-16 w-16 rounded-full bg-white/20 flex items-center justify-center text-white font-bold text-3xl">
                  {displayBrandName.charAt(0).toUpperCase()}
                </div>
              )}
            </div>
            <div className="flex-1 flex flex-col items-center justify-center text-center">
              <h3 className="font-bold text-white text-xs leading-tight">{displayBrandName}</h3>
              <div className="flex items-center justify-center gap-1.5">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                </span>
                <span className="text-[11px] text-white/70 font-medium">Online now</span>
              </div>
              {muteState.isAiMuted && (
                <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border px-2 py-[2px] text-[10px] font-medium tracking-wide backdrop-blur-md bg-amber-500/15 text-amber-300 border-amber-500/30">
                  <span className="h-1.5 w-1.5 rounded-full animate-pulse bg-amber-400" />
                  Owner speaking
                </div>
              )}
              {hasClientMemory && !preview && (
                <div
                  className="mt-1 inline-flex items-center gap-1.5 rounded-full border px-2 py-[2px] text-[10px] font-medium tracking-wide backdrop-blur-md"
                  style={{
                    borderColor: "var(--w-accent, #D4AF37)",
                    color: "var(--w-accent, #D4AF37)",
                    backgroundColor: "color-mix(in srgb, var(--w-accent, #D4AF37) 12%, transparent)",
                  }}
                  title={clientMemories.preferences ? `Preferences: ${clientMemories.preferences}` : "We recognize you from prior conversations"}
                >
                  <span className="h-1.5 w-1.5 rounded-full animate-pulse" style={{ backgroundColor: "var(--w-accent, #D4AF37)" }} />
                  {clientMemories.client_name
                    ? `Recognized · ${clientMemories.client_name}`
                    : clientMemories.company_name
                      ? `Recognized · ${clientMemories.company_name}`
                      : "Cognitive Memory Active"}
                </div>
              )}
            </div>
             <div className="relative flex items-center gap-3">
                 <Button
                   className="h-9 w-9 rounded-full text-white shrink-0 flex items-center justify-center"
                   style={{ backgroundColor: "var(--w-primary, #0097b2)" }}
                   onClick={() => {
                     const next = !voiceEnabled;
                     setVoiceEnabled(next);
                     localStorage.setItem("ovgweb_voice_mute", next ? "" : "true");
                      if (audioRef.current) {
                        audioRef.current.pause();
                        audioRef.current.currentTime = 0;
                        if (audioUrlRef.current) {
                          URL.revokeObjectURL(audioUrlRef.current);
                          audioUrlRef.current = null;
                        }
                      }
                   }}
                 >
                  {voiceEnabled ? <Volume2 className="h-5 w-5 flex-shrink-0 text-white" /> : <VolumeX className="h-5 w-5 flex-shrink-0 text-white" />}
                </Button>
                <Button className="h-9 w-9 rounded-full text-white shrink-0 flex items-center justify-center" style={{ backgroundColor: "var(--w-primary, #0097b2)" }} onClick={() => setShowResetConfirm(true)}>
                  <RefreshCw className="h-5 w-5 flex-shrink-0 text-white" />
                </Button>
                <Button className="h-9 w-9 rounded-full text-white shrink-0 flex items-center justify-center" style={{ backgroundColor: "var(--w-primary, #0097b2)" }} onClick={() => {
                   if (audioRef.current) {
                     audioRef.current.pause();
                     audioRef.current.currentTime = 0;
                     if (audioUrlRef.current) {
                       URL.revokeObjectURL(audioUrlRef.current);
                       audioUrlRef.current = null;
                     }
                   }
                  setIsOpen(false);
                }}>
                  <X className="h-5 w-5 flex-shrink-0 text-white" />
                </Button>
              </div>
          </div>

          {/* Messages */}
          <div className={preview ? "relative overflow-y-auto p-4 space-y-2 bg-transparent flex-1 min-h-0" : "relative overflow-y-auto p-4 space-y-2 bg-transparent h-[40vh] sm:h-[320px] max-h-[450px]"}>
            <AnimatePresence>
              {showSyncBadge && (
                <motion.div
                  initial={{ y: -50, opacity: 0 }}
                  animate={{ y: 10, opacity: 1 }}
                  exit={{ y: -20, opacity: 0 }}
                  className="absolute left-1/2 -translate-x-1/2 z-[9999] w-[90%] pointer-events-none"
                >
                  <div className="bg-emerald-600 text-white text-[10px] font-bold py-2 px-4 rounded-full shadow-2xl flex items-center justify-center gap-2 border border-white/30 backdrop-blur-md">
                    <ShieldCheck className="h-3.5 w-3.5 animate-pulse" />
                    {config.syncBadgeText || "BOOKING SECURED"}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {messages.map((msg) => {
              const time = new Date(msg.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
              const isUser = msg.role === "user";
              const isBrandingAction = msg.action?.type === 'APPLY_BRANDING_THEME';
              return (
                <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`relative max-w-[75%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed backdrop-blur-md border-b-2 ${
                      isUser
                        ? "widget-msg-user text-amber-800 rounded-tr-sm shadow-lg"
                        : "widget-msg-assistant bg-gradient-to-br from-white/95 to-gray-50/95 text-amber-800 rounded-tl-sm shadow-lg shadow-gray-100/30"
                    }`}
                  >
                    <span className="font-light whitespace-pre-wrap">{msg.text}</span>
                    {isBrandingAction && (
                      <div className="mt-3 flex gap-2">
                        <button
                          onClick={() => window.dispatchEvent(new CustomEvent('branding-concierge:confirm'))}
                          className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/30 bg-white/90 text-gray-800 hover:bg-white transition-colors shadow-sm"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={() => {
                            setMessages((prev) => prev.filter((m) => m.id !== msg.id));
                          }}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-gray-300 bg-transparent text-gray-600 hover:bg-gray-100 transition-colors"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                    <span className="ml-2 inline-flex items-end float-right text-[9px] text-amber-600/70 mt-1.5 pl-2 leading-none whitespace-nowrap font-mono">
                      {mounted ? time : ""}
                    </span>
                  </div>
                </div>
              );
            })}
            {isTyping && (
              <div className="px-2 py-3">
                <div className="flex items-center gap-2 text-amber-800 text-sm font-light">
                  <span className="animate-pulse">Concierge is typing</span>
                  <span className="animate-bounce delay-100">.</span>
                  <span className="animate-bounce delay-200">.</span>
                  <span className="animate-bounce delay-300">.</span>
                </div>
                <div className="mt-2 h-1 rounded-full overflow-hidden">
                  <div className="widget-thinking-bar h-full w-full animate-pulse bg-[length:200%_100%]"></div>
                </div>
              </div>
            )}

            {messages.length <= 1 && !isTyping && (
              <div className="flex flex-wrap gap-2 px-1 pt-2">
                {suggestedActions.map((action) => (
                  <button
                    key={action.label}
                    onClick={() =>
                      action.actionType === 'link'
                        ? window.open(action.payload, '_blank', 'noopener,noreferrer')
                        : sendMessageDirect(action.payload)
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-full transition-colors"
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      color: 'rgba(255, 255, 255, 0.88)',
                    }}
                  >
                    {action.label}
                  </button>
                ))}

                <button
                  onClick={() => openWhatsApp(config.phone ?? "27760330046", `Hi ${displayBrandName}, I'd like to speak to a consultant.`)}
                  className="px-3 py-1.5 text-xs font-bold rounded-full border border-green-400/50 bg-green-50 text-green-700 hover:bg-green-100 transition-colors shadow-sm flex items-center gap-1"
                >
                  💬 Speak to a consultant
                </button>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {leadFormOpen && !preview ? (
            /* Lead form: the account has no conversations left, so visitors
               leave their details for the business instead of chatting. */
            <div className="relative widget-footer p-4 border-t border-gray-300/50 overflow-hidden">
              <div className="absolute inset-0 bg-black/40" />
              <div className="relative flex flex-col gap-2">
                {leadFormState === 'sent' ? (
                  <p className="text-sm text-white" role="status">
                    Thanks, we have your details and will be in touch soon.
                  </p>
                ) : (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void submitLeadForm();
                    }}
                  >
                    <p className="text-sm text-white">
                      Leave your details and we&apos;ll get back to you.
                    </p>
                    <input
                      type="text"
                      value={leadForm.name}
                      onChange={(e) => setLeadForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="Your name"
                      aria-label="Your name"
                      autoComplete="name"
                      maxLength={120}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white/90 text-black text-sm"
                    />
                    <input
                      type="tel"
                      value={leadForm.phone}
                      onChange={(e) => setLeadForm((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="Phone number"
                      aria-label="Phone number"
                      autoComplete="tel"
                      maxLength={40}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white/90 text-black text-sm"
                    />
                    <textarea
                      value={leadForm.message}
                      onChange={(e) => setLeadForm((prev) => ({ ...prev, message: e.target.value }))}
                      placeholder="How can we help?"
                      aria-label="How can we help?"
                      maxLength={1000}
                      rows={2}
                      className="px-3 py-2 rounded-lg border border-gray-300 bg-white/90 text-black text-sm resize-none"
                    />
                    {leadFormError && (
                      <p className="text-xs text-red-300" role="alert">{leadFormError}</p>
                    )}
                    <Button
                      type="submit"
                      disabled={leadFormState === 'sending'}
                      style={{ backgroundColor: "var(--w-primary, #0097b2)" }}
                      className="text-white rounded-lg h-10"
                    >
                      {leadFormState === 'sending' ? 'Sending…' : 'Send my details'}
                    </Button>
                  </form>
                )}
              </div>
            </div>
          ) : (
          <>
          {/* STT Layer - Dedicated transcription band anchored near PTT controls */}
          <div className="relative w-full px-4 h-5 flex items-center justify-center border-t border-gray-300/30 bg-black/20">
            {(() => {
              const displayTranscript = preview
                ? (previewRecording ? previewInterim : '')
                : (isRecording ? interimTranscript : transcript);
              return (
                <span className={`text-[10px] font-mono uppercase tracking-tight italic transition-opacity duration-200 ${
                  displayTranscript ? 'opacity-100' : 'opacity-0'
                }`} style={{ color: 'var(--w-primary, #0097b2)' }}>
                  {displayTranscript ? `Detected: "${displayTranscript}"` : ''}
                </span>
              );
            })()}
          </div>

          {/* Input / Footer Area */}
          <div className="relative widget-footer p-4 border-t border-gray-300/50 overflow-hidden">
            <div className="absolute inset-0 bg-black/40" />

            <div className="relative flex gap-2 items-center">
              {/* Microphone Button - Bound to useAnonVoice (anon-tolerant pipeline).
                  Hidden entirely when the reseller disables voice features,
                  so the client-side widget can ship without voice input. */}
              {effectiveVoiceFeaturesEnabled && !voiceOff && (
                <Button
                  onMouseDown={() => {
                    if (preview) startPreviewListening();
                    else startListening();
                  }}
                  onMouseUp={() => {
                    if (preview) stopPreviewListening();
                    else stopListeningAndProcess();
                  }}
                  onMouseLeave={() => {
                    if (preview && previewRecording) stopPreviewListening();
                    // Regular PTT ignores mouseleave to avoid scale-induced
                    // false positives; onMouseUp on the pressed element still
                    // fires even when the pointer is dragged away.
                  }}
                  onTouchStart={(e) => {
                    e.preventDefault();
                    if (preview) startPreviewListening();
                    else startListening();
                  }}
                  onTouchEnd={(e) => {
                    e.preventDefault();
                    if (preview) stopPreviewListening();
                    else stopListeningAndProcess();
                  }}
                  onTouchCancel={() => {
                    if (preview && previewRecording) stopPreviewListening();
                    else abortRecording();
                  }}
                  aria-label={isRecording ? "Release to stop listening" : "Hold to talk"}
                  className={`shrink-0 h-11 w-11 flex items-center justify-center rounded-full ${isRecording ? "text-blue-500 animate-pulse scale-110" : "widget-mic"}`}
                >
                   {isRecording ? <MicOff className="h-5 w-5 flex-shrink-0" /> : <Mic className="h-5 w-5 flex-shrink-0" />}
                </Button>
              )}

              {/* Text Input */}
              <input
                type="text"
                value={input}
                onChange={e => setInput(e.target.value)}
                placeholder={isRecording ? "🎤 Listening..." : "Type your message..."}
                className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-gray-300 bg-white/90 text-black"
                onKeyDown={e => e.key === "Enter" && sendMessageDirect(input)}
              />

              {/* Send Button */}
              <Button
                onClick={() => sendMessageDirect(input)}
                aria-label="Send message"
                style={{ backgroundColor: "var(--w-primary, #0097b2)" }}
                className="text-white h-11 w-11 flex items-center justify-center rounded-full shrink-0"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </div>
          </>
          )}

          {poweredBy && !preview && (
            <div className="px-4 py-1 text-center text-[10px] text-gray-400 bg-black/30">
              Powered by <ProviderCredit name={poweredBy} />
            </div>
          )}
        </div>
      )}

      {/* ===== FLOATING BUBBLE ===== */}
      {/* Geometry contract: the bubble MUST stay bottom-6/right-6 (24px margins
          + 56px circle = the 80x80 minimized iframe footprint the /widget/embed
          loader boots at). cornerStyle(widgetPosition) is deliberately NOT
          applied here: the embed loader never repositions the iframe for other
          corners, so following widgetPosition would clip the orb or strand it
          outside the frame. */}
      {!preview && !isOpen && !showConsent && (
        <button
          onClick={handleOpenChat}
          aria-label="Open chat"
          className="fixed bottom-6 right-6 z-[10000] h-14 w-14 rounded-full shadow-2xl hover:scale-110 transition-all flex items-center justify-center widget-bubble ring-1 ring-white/20 overflow-hidden"
          style={{
            background: `linear-gradient(135deg, color-mix(in srgb, var(--w-primary, #0097b2) 82%, white) 0%, var(--w-primary, #0097b2) 50%, color-mix(in srgb, var(--w-primary, #0097b2) 78%, black) 100%)`,
            boxShadow: `0 6px 24px color-mix(in srgb, var(--w-primary, #0097b2) 45%, transparent)`,
          }}
        >
          {displayLogoUrl && !bubbleLogo.failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- Dynamic third-party logo URL; next/image remotePatterns cannot be configured for arbitrary user-provided domains in embed mode.
            <img
              src={displayLogoUrl}
              alt=""
              className="h-9 w-9 rounded-full object-contain bg-white shadow-sm"
              onError={() => setBubbleLogo({ url: displayLogoUrl, failed: true })}
            />
          ) : (
            <MessageCircle className="h-6 w-6 text-white" />
          )}
        </button>
      )}
    </>
  );
};

export default ChatWidget;