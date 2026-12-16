'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Volume2,
  VolumeX,
  RefreshCw,
  Sliders,
  Download,
  Sparkles,
  Plus,
  Trash,
  Info,
  Lock,
  Unlock,
  FileAudio,
  FolderOpen,
  Upload,
  Settings,
  Layers,
  MessageSquare,
  X,
  Search,
  Star,
  Activity,
  History,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Copy,
  Check,
  Mic,
  GripVertical,
  ChevronDown,
  Smile,
  BookOpen,
  Sun,
  Moon,
  CheckSquare,
  Square,
  RotateCw,
  SkipForward,
  FolderArchive,
  CircleCheckBig
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';
import { Slider } from '@/components/ui/slider';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,

} from '@/components/ui/dropdown-menu';
import { getVoices, getVoice } from '@/app/actions/manage-voices';
import { getModels, ElevenLabsModel } from '@/app/actions/manage-models';
import { generateSpeechWorkbench, TtsWorkbenchRequest } from '@/app/actions/create-speech-workbench';
import { generateSpeechToSpeech } from '@/app/actions/create-speech-to-speech';
import { createDialogueWorkbench, DialogueLineInput } from '@/app/actions/create-dialogue-workbench';
import { DEFAULT_MODELS, getModelCapabilities, estimateCredits } from '@/lib/models';
import { useTheme } from 'next-themes'
import { StoragePanel } from '@/components/storage-panel';
import { LongformStudio } from '@/components/longform-studio';
import { LocalPlayer, PendingRequests, downloadTake, Timings } from '@/components/render-history';
import { useLocalDraft } from '@/hooks/use-local-draft';
import { updateAssemblyLocal } from '@/lib/client-db';
import { submitRender, downloadBlob, type RenderInput } from '@/lib/render-queue';
import { assemble } from '@/lib/assemble';
import { useKey } from '@/components/key-provider';
import {
  getHistoryMetadataLocal, deleteGenerationsLocal, selectBestTakeLocal, toggleStarLocal,
  type ClientHistoryItem,

  getCustomVoicesLocal,
  saveCustomVoiceLocal,
  deleteCustomVoiceLocal,
  saveCustomVoicesBulkLocal,
  clearCustomVoicesLocal,
  getProjectsLocal,
  saveProjectLocal,
  deleteProjectLocal,

  type ClientProject
} from '@/lib/client-db';
import { Skeleton } from '@/components/ui/skeleton';
import { getSubscriptionInfo } from '@/app/actions/manage-api-key';
import JSZip from 'jszip';
import { nanoid } from 'nanoid';

function formatBytes(bytes: number, decimals = 1) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

type HistoryItem = ClientHistoryItem;
type Rendered = HistoryItem & {audioUrl:string; saved:boolean};
const errorMessage = (e:unknown) => e instanceof Error ? e.message : 'Operation failed';
function read(key:string) {try {return localStorage.getItem(key)}catch{return null}}
function listOf<T>(key:string,accept:(item:T)=>boolean):T[] {
  try {
    const list=JSON.parse(read('tts-workbench-'+key) || '[]')
    return Array.isArray(list) ? list.filter(i=>i!=null && accept(i)) : []
  } catch {return []}
}
function validFraction(v:string|null, fallback:number){
  return v!==null && Number.isFinite(+v) && +v>=0 && +v<=1?+v:fallback
}
const ids = ['expressive','chunking','dialogue','voice2voice','history','assembly'] as const
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]
function blobString(file:Blob): Promise<string> {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(Error('Failed to read audio'))
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.readAsDataURL(file)
  })
}

interface CustomVoice {
  voiceId: string;
  name: string;
  previewUrl?: string;
  isCustom?: boolean;
  labels?: Record<string, string>;
  [key: string]: unknown;
}

const DEFAULT_STATIC_VOICES: CustomVoice[] = [
  { voiceId: 'pNInz6obpgfrhhF21wbu', name: 'Adam', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/pNInz6obpgfrhhF21wbu/previews' },
  { voiceId: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/21m00Tcm4TlvDq8ikWAM/previews' },
  { voiceId: 'AZnzlk1XvdvUeBnXmlld', name: 'Dom', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/AZnzlk1XvdvUeBnXmlld/previews' },
  { voiceId: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/EXAVITQu4vr4xnSDxMaL/previews' },
  { voiceId: 'ErXwobaYiN019PkySvjV', name: 'Antoni', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/ErXwobaYiN019PkySvjV/previews' },
  { voiceId: 'IKne3meq5aKb9J77u7Od', name: 'Charlie', labels: { gender: 'male', accent: 'australian' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/IKne3meq5aKb9J77u7Od/previews' },
  { voiceId: 'LcfcDJNQAoq5tPVgBhxt', name: 'Emily', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/LcfcDJNQAoq5tPVgBhxt/previews' },
  { voiceId: 'N2lVSClDTbgTEoM7GA8Z', name: 'Callum', labels: { gender: 'male', accent: 'transatlantic' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/N2lVSClDTbgTEoM7GA8Z/previews' },
  { voiceId: 'ThT52A15M5dRv5d5SsfT', name: 'Dorothy', labels: { gender: 'female', accent: 'british' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/ThT52A15M5dRv5d5SsfT/previews' },
  { voiceId: 'TxGEqn74Ms83DGZEd2sb', name: 'Josh', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/TxGEqn74Ms83DGZEd2sb/previews' },
  { voiceId: 'XB0fDUncoZt2wGAee1A9', name: 'Charlotte', labels: { gender: 'female', accent: 'british' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/XB0fDUncoZt2wGAee1A9/previews' },
  { voiceId: 'XrExMAJg3McTxWvwvl4m', name: 'Matilda', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/XrExMAJg3McTxWvwvl4m/previews' },
  { voiceId: 'bV5zNSmMjUtnn15C5k1y', name: 'Jeremy', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/bV5zNSmMjUtnn15C5k1y/previews' },
  { voiceId: 'flq6f7yk4E4fQWj5Gph1', name: 'Michael', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/flq6f7yk4E4fQWj5Gph1/previews' },
  { voiceId: 'g5N2iTrvR5m0ndtfp67X', name: 'Ethan', labels: { gender: 'male', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/g5N2iTrvR5m0ndtfp67X/previews' },
  { voiceId: 'jB5zNSmMjUtnn15C5k1y', name: 'Gigi', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/jB5zNSmMjUtnn15C5k1y/previews' },
  { voiceId: 'onwF2XsffZPyUX2535n', name: 'Daniel', labels: { gender: 'male', accent: 'british' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/onwF2XsffZPyUX2535n/previews' },
  { voiceId: 'pFZP5JQG7TpvDq8ikWAM', name: 'Lily', labels: { gender: 'female', accent: 'american' }, previewUrl: 'https://api.elevenlabs.io/v1/voices/pFZP5JQG7TpvDq8ikWAM/previews' }
];

const EMOTION_TAGS = [
  // Basic Emotions & Expressions
  { label: '😊 Happy', tag: '[happy]' },
  { label: '😢 Sad', tag: '[sad]' },
  { label: '🔥 Excited', tag: '[excited]' },
  { label: '🤔 Thoughtful', tag: '[thoughtful]' },
  { label: '😂 Laughs', tag: '[laughs]' },
  { label: '🤫 Whispers', tag: '[whispers]' },
  { label: '😮 Sighs', tag: '[sighs]' },
  { label: '⏱️ Pause', tag: '[short pause]' },

  // Educational & Reassurance (For Children & Helpers)
  { label: '⚠️ Gentle Warning', tag: '[gentle warning, cautionary tone]' },
  { label: '🚀 Inspiring', tag: '[inspiring and confident]' },
  { label: '💡 Explaining', tag: '[instructional, clear and detailed, drawing attention]' },
  { label: '🏆 Praising', tag: '[proudly praising, congratulatory]' },
  { label: '🤗 Reassuring', tag: '[reassuring, encouraging, comforting]' },
  { label: '❤️ Warm & Confident', tag: '[warmly reassuring, confident voice]' },
  { label: '🎈 Playful', tag: '[playful, friendly, cheerful]' },
  { label: '🧐 Curious', tag: '[curious, questioning, mysterious]' },
  { label: '📖 Storytelling', tag: '[magical storytelling, engaging narrator]' },
  { label: '🤩 Enthusiastic', tag: '[enthusiastic, amazed]' }
];

const OUTPUT_FORMATS = [
  { value: 'mp3_44100_128', label: 'MP3 128kbps (Default)' },
  { value: 'mp3_44100_192', label: 'MP3 192kbps (Creator+)' },
  { value: 'wav_44100', label: 'WAV 44.1kHz (Pro+)' },
  { value: 'pcm_44100', label: 'PCM 44.1kHz (Pro+)' },
  { value: 'opus_48000_128', label: 'Opus 128kbps' }
];

export default function TextToSpeechPage() {
  const [apiKey, setKey] = useKey();

  // Navigation Tabs
  const [activeTab, setActiveTab] = useState<'expressive' | 'chunking' | 'dialogue' | 'voice2voice' | 'assembly' | 'history'>('expressive');

  // Custom UI/UX States
  const isApiKeyMissing = !apiKey;
  const [showFavoritesOnly, setShowFavoritesOnly] = useState<boolean>(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Voice-to-Voice (Speech-to-Speech) State
  const [stsSourceAudioBase64, setStsSourceAudioBase64] = useState<string | null>(null);
  const [stsSourceAudioUrl, setStsSourceAudioUrl] = useState<string | null>(null);
  const [stsFileName, setStsFileName] = useState<string | null>(null);
  const [stsFileSizeFormatted, setStsFileSizeFormatted] = useState<string | null>(null);
  const [stsFileType, setStsFileType] = useState<string | null>(null);
  const [isDraggingStsFile, setIsDraggingStsFile] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingTime, setRecordingTime] = useState<number>(0);
  const [removeBackgroundNoise, setRemoveBackgroundNoise] = useState<boolean>(false);
  const [isConvertingSTS, setIsConvertingSTS] = useState<boolean>(false);

  const recordingRequested=useRef(false)
  const mediaRecorderRef = useRef<MediaRecorder|null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval>|null>(null);

  const stsSourceAudioRef = useRef<HTMLAudioElement | null>(null);
  const stsResultAudioRef = useRef<HTMLAudioElement | null>(null);

  const handleSourceAudioPlay = () => {
    if (stsResultAudioRef.current && !stsResultAudioRef.current.paused) {
      stsResultAudioRef.current.pause();
    }
  };

  const handleResultAudioPlay = () => {
    if (stsSourceAudioRef.current && !stsSourceAudioRef.current.paused) {
      stsSourceAudioRef.current.pause();
    }
  };

  // Voice-to-Voice Batch Mode State
  const [stsMode, setStsMode] = useState<'single' | 'batch'>('single');

  type StsBatchItem = {
    id: string;
    file: File;
    sourceUrl: string;

    fileName: string;
    fileSizeFormatted: string;
    fileType: string;
    status: 'pending' | 'processing' | 'success' | 'error' | 'skipped';
    errorMsg?: string;
    result?: Rendered;
    overrideVoiceId?: string;
    selectedForZip?: boolean;
    approved?: boolean;
  };

  const [stsBatchItems, setStsBatchItems] = useState<StsBatchItem[]>([]);
  const [isProcessingBatch, setIsProcessingBatch] = useState<boolean>(false);
  const [currentBatchIndex, setCurrentBatchIndex] = useState<number>(-1);
  const [regeneratingItemId, setRegeneratingItemId] = useState<string | null>(null);
  const isSkippingItemRef = useRef<boolean>(false);
  const activeGlobalAudioRef = useRef<HTMLAudioElement | null>(null);

  const handleGlobalAudioPlay = (audioElement: HTMLAudioElement) => {
    if (activeGlobalAudioRef.current && activeGlobalAudioRef.current !== audioElement) {
      activeGlobalAudioRef.current.pause();
    }
    activeGlobalAudioRef.current = audioElement;
  };

  useEffect(() => {
    const handleGlobalDrag = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener('dragover', handleGlobalDrag);
    window.addEventListener('drop', handleGlobalDrag);
    return () => {
      window.removeEventListener('dragover', handleGlobalDrag);
      window.removeEventListener('drop', handleGlobalDrag);
    };
  }, []);


  // Core Data
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [voices, setVoices] = useState<any[]>([]);
  const [models, setModels] = useState<ElevenLabsModel[]>(DEFAULT_MODELS);
  // Automatic persistence handlers
  const safeSetLocalStorage = useCallback((key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch (e: unknown) {
      const err = e as { name?: string; message?: string };
      if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
        console.error('Storage quota exceeded!', e);
        if (typeof window !== 'undefined') {
          const now = Date.now();
          const win = window as unknown as { __lastQuotaToastTime?: number };
          if (!win.__lastQuotaToastTime || now - win.__lastQuotaToastTime > 5000) {
            win.__lastQuotaToastTime = now;
            toast.error('Browser storage limit exceeded. Please delete some old audio files to free space.');
          }
        }
      }
    }
  }, []);

  // Models State (Per-Tab Isolation)
  const [ttsModelId, setTtsModelId] = useState<string>("eleven_v4");
  const [v2vModelId, setV2vModelId] = useState<string>('eleven_multilingual_sts_v2');
  const [dialogueModelId,setDialogueModelId]=useState('eleven_v3')
  const [language,setLanguage]=useState('')
  const [clone,setClone]=useState('')
  const [dictionary,setDictionary]=useState('')
  const [dictionaryVersion,setDictionaryVersion]=useState('')
  const [creditCap,setCreditCap]=useState('')
  const [historySearch,setHistorySearch]=useState('')
  const [historyLimit,setHistoryLimit]=useState(24)
  const [longOpened,setLongOpened]=useState(false)
  const [transferId,setTransferId]=useState(0)
  const [initialJobId,setInitialJobId]=useState<string|null>(null)
  useEffect(()=>{ if(activeTab==='chunking')setLongOpened(true) },[activeTab])
  const selectedModelId = activeTab === 'voice2voice' ? v2vModelId : activeTab==='dialogue'?dialogueModelId:ttsModelId;
  const model=models.find(m=>m.model_id===selectedModelId)
  const cap=getModelCapabilities(selectedModelId,model)
  const isDialogue=activeTab==='dialogue'
  const filteredModels=models.filter(m=>{
    const c=getModelCapabilities(m.model_id,m)
    return activeTab==='voice2voice'?c.sts:isDialogue?c.dialogue:c.tts
  })
  const missingModel=!filteredModels.some(m=>m.model_id===selectedModelId)

  const handleModelChange = (modelId: string) => {
    if (activeTab === 'voice2voice') {
      setV2vModelId(modelId);
      safeSetLocalStorage('tts-workbench-v2v-model-id', modelId);
     } else if (activeTab==='dialogue'){
      setDialogueModelId(modelId)
      safeSetLocalStorage('tts-workbench-dialogue-model-id',modelId)
    } else {
      setTtsModelId(modelId);
      safeSetLocalStorage('tts-workbench-tts-model-id', modelId);
    }
  };

  // Voice State (Per-Tab Memory)
  const [expressiveVoiceId, setExpressiveVoiceId] = useState<string>('');
  const [chunkingVoiceId, setChunkingVoiceId] = useState<string>('');
  const [dialogueVoiceId, setDialogueVoiceId] = useState<string>('');
  const [v2vVoiceId, setV2vVoiceId] = useState<string>('');

  const selectedVoiceId =
    activeTab === 'voice2voice' ? v2vVoiceId :
    activeTab === 'chunking' ? chunkingVoiceId :
    activeTab === 'dialogue' ? dialogueVoiceId :
    expressiveVoiceId;

  const handleVoiceSelect = useCallback((voiceId: string) => {
    if (activeTab === 'voice2voice') {
      setV2vVoiceId(voiceId);
      safeSetLocalStorage('tts-workbench-voice-v2v', voiceId);
    } else if (activeTab === 'chunking') {
      setChunkingVoiceId(voiceId);
      safeSetLocalStorage('tts-workbench-voice-chunking', voiceId);
    } else if (activeTab === 'dialogue') {
      setDialogueVoiceId(voiceId);
      safeSetLocalStorage('tts-workbench-voice-dialogue', voiceId);
    } else {
      setExpressiveVoiceId(voiceId);
      safeSetLocalStorage('tts-workbench-voice-expressive', voiceId);
    }
  }, [activeTab, safeSetLocalStorage]);

  const setSelectedVoiceId = useCallback((voiceId: string) => {
    handleVoiceSelect(voiceId);
  }, [handleVoiceSelect]);

  // Generation Params
  const [text, setText] = useState<string>('');
  const [stability, setStability] = useState<number>(0.55);
  const [similarityBoost, setSimilarityBoost] = useState<number>(0.8);
  const [style, setStyle] = useState<number>(0.2);
  const [speed, setSpeed] = useState<number>(1.0);
  const [useSpeakerBoost, setUseSpeakerBoost] = useState<boolean>(true);
  const [seed, setSeed] = useState<string>('');
  const [isSeedLocked, setIsSeedLocked] = useState<boolean>(false);
  const [takesCount, setTakesCount] = useState<number>(1);
  const [outputFormat, setOutputFormat] = useState<string>('mp3_44100_128');
  const [applyTextNormalization, setApplyTextNormalization] = useState<'auto' | 'on' | 'off'>('auto');
  const [withTimestamps, setWithTimestamps] = useState<boolean>(true);
  const generateId = () => Math.random().toString(36).substring(2, 9);

  const [dialogueLines, setDialogueLines] = useState<(DialogueLineInput & { id: string })[]>([
    { id: generateId(), text: '', voiceId: '' }
  ]);

  // Drag and Drop State for Dialogue Lines
  const dragItem = useRef<number | null>(null);
  const dragOverItem = useRef<number | null>(null);

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, position: number) => {
    dragItem.current = position;
    // Optional visual tweak during drag
    requestAnimationFrame(() => {
      e.currentTarget.style.opacity = '0.4';
    });
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>, position: number) => {
    dragOverItem.current = position;
  };

  const handleDragEnd = (e: React.DragEvent<HTMLDivElement>) => {
    e.currentTarget.style.opacity = '1';
    if (dragItem.current !== null && dragOverItem.current !== null && dragItem.current !== dragOverItem.current) {
      const _dialogueLines = [...dialogueLines];
      const draggedItemContent = _dialogueLines.splice(dragItem.current, 1)[0];
      _dialogueLines.splice(dragOverItem.current, 0, draggedItemContent);
      setDialogueLines(_dialogueLines);
    }
    dragItem.current = null;
    dragOverItem.current = null;
  };

  // Chunking Tab State
  const [chunkText, setChunkText] = useState<string>('');


  // Loading & Generation Status
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [voicesLoading, setVoicesLoading] = useState<boolean>(true);
  const [modelsLoading, setModelsLoading] = useState<boolean>(true);
  const [currentResult, setCurrentResult] = useState<Rendered|null>(null)
  const [currentTakesResults, setCurrentTakesResults] = useState<Rendered[]>([])
  const busyRef=useRef(false)
  const sourceMime=useRef('')
  const busy=isProcessingBatch||isGenerating||isConvertingSTS||!!regeneratingItemId
  const mounted=useRef(true)
  const retained=useRef(new Set<string>())
  useEffect(()=>{
    const live=new Set([currentResult?.audioUrl, ...currentTakesResults.map(t=>t.audioUrl),stsSourceAudioUrl,
      ...stsBatchItems.flatMap(t=>[t.result?.audioUrl,t.sourceUrl])].filter((v):v is string=>!!v))
    retained.current.forEach(url=>{if(!live.has(url))URL.revokeObjectURL(url)})
    retained.current=live
  },[currentResult,currentTakesResults,stsBatchItems,stsSourceAudioUrl])
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;retained.current.forEach(url=>URL.revokeObjectURL(url))
    previewAudioRef.current?.pause()
    if(recordingTimerRef.current)clearInterval(recordingTimerRef.current)
    const recorder=mediaRecorderRef.current as MediaRecorder|null
    if(recorder){recorder.onstop=null;recorder.stream.getTracks().forEach(track=>track.stop())}
  }},[])

  // Rate Limit & Auth Errors
  const [rateLimitSeconds, setRateLimitSeconds] = useState<number>(0);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authModalKey, setAuthModalKey] = useState<string>('');
  const [isSavingKey, setIsSavingKey] = useState<boolean>(false);

  useEffect(() => {
    if (rateLimitSeconds > 0) {
      const timer = setInterval(() => setRateLimitSeconds(prev => prev - 1), 1000);
      return () => clearInterval(timer);
    }
  }, [rateLimitSeconds]);

  useEffect(()=>{
    const sync=()=>setRateLimitSeconds(Math.max(0,Math.ceil((Number(read('workbench:cooldown'))-Date.now())/1000))||0)
    sync()
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[])
  const handleApiError=(error:string,delay?:number|null)=>{
    if(/\b401\b/.test(error))setShowAuthModal(true)
    if(delay || /\b429\b/.test(error)){
      const ms=Math.max(delay||3000,1000)
      setRateLimitSeconds(Math.ceil(ms/1000))
      safeSetLocalStorage('workbench:cooldown',String(Math.max(Number(read('workbench:cooldown'))||0,Date.now()+ms)))
    }
  };

  // UI Helpers
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [voiceSearch, setVoiceSearch] = useState<string>('');
  const [voiceListLimit, setVoiceListLimit] = useState<number>(80);
  const [favoriteVoices, setFavoriteVoices] = useState<string[]>([]);
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [projects, setProjects] = useState<ClientProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isCreateProjOpen, setIsCreateProjOpen] = useState<boolean>(false);
  const [newProjName, setNewProjName] = useState<string>('');
  const [newProjDesc, setNewProjDesc] = useState<string>('');
  const [bestTakes, setBestTakes] = useState<Record<string, string>>({});
  const [assemblyQueue, setAssemblyQueue] = useState<HistoryItem[]>([]);
  const [assemblyPauseMs, setAssemblyPauseMs] = useState<number>(500);
  const [isMergingAudio, setIsMergingAudio] = useState<boolean>(false);
  const [starredTakeIds, setStarredTakeIds] = useState<string[]>([]);
  const [showStarredClipsOnly, setShowStarredClipsOnly] = useState<boolean>(false);
  const [subInfo, setSubInfo] = useState<{ tier: string; characterCount: number; characterLimit: number; resetDate: string; } | null>(null);
  const [sessionStats, setSessionStats] = useState<{ charactersUsed: number; generationsCount: number; }>({ charactersUsed: 0, generationsCount: 0 });
  const [snippets, setSnippets] = useState<{ id: string; title: string; text: string; }[]>([]);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [showTags, setShowTags] = useState<boolean>(false);
  const [showSnippets, setShowSnippets] = useState<boolean>(false);
  const [customTags, setCustomTags] = useState<{ label: string; tag: string; }[]>([]);
  const [newTagLabel, setNewTagLabel] = useState<string>('');
  const [newTagPrompt, setNewTagPrompt] = useState<string>('');
  const [isAddingTag, setIsAddingTag] = useState<boolean>(false);
  const [zoomLevel, setZoomLevel] = useState<number>(100);
  const [themeColor, setThemeColor] = useState<'zinc' | 'purple' | 'green' | 'blue' | 'amber'>('zinc');
  const {setTheme}=useTheme()
  const [themeMode, setThemeMode] = useState<'light' | 'dark'>('dark');
  const [isLoaded, setIsLoaded] = useState<boolean>(false);

  const [globalVolume,setGlobalVolume]=useState(1)
  const [previousVolume,setPreviousVolume]=useState(1)
  const draft=useLocalDraft({key:'tts-workbench-text',value:text,apply:setText,enabled:isLoaded})
  const linesDraft=useLocalDraft({key:'tts-workbench-dialogue-lines',value:JSON.stringify(dialogueLines.map(({text,voiceId})=>({text,voiceId}))),enabled:isLoaded,
    apply:v=>{
      const lines=v?JSON.parse(v):[{text:'',voiceId:dialogueVoiceId}]
      if(!Array.isArray(lines)||!lines.length||!lines.every(l=>typeof l?.text==='string'&&typeof l.voiceId==='string'))throw Error('Invalid draft')
      setDialogueLines(lines.map(l=>({...l,id:nanoid()})))
    }})
  const [longDraft,setLongDraft]=useState(false)
  const warnOnExit=busy||isRecording||currentResult?.saved===false||stsBatchItems.some(t=>t.result?.saved===false)
  useEffect(()=>{
    if(!warnOnExit)return
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[warnOnExit])
  const [longBusy,setLongBusy]=useState(false)
  const [zeroRetention,setZeroRetention]=useState(false)
  useEffect(()=>{
    if(!isLoaded)return
    safeSetLocalStorage('tts-workbench-active-tab',activeTab)
  },[activeTab,isLoaded,safeSetLocalStorage])
  useEffect(()=>{
    if(isLoaded && selectedVoiceId)safeSetLocalStorage('tts-workbench-selected-voice-id',selectedVoiceId)
  },[selectedVoiceId,isLoaded,safeSetLocalStorage])
  useEffect(()=>{
    if(!isLoaded)return
    safeSetLocalStorage('tts-workbench-stability',String(stability))
    safeSetLocalStorage('tts-workbench-similarity',String(similarityBoost))
    safeSetLocalStorage('tts-workbench-seed',seed)
    safeSetLocalStorage('tts-workbench-seed-locked',String(isSeedLocked))
    safeSetLocalStorage('tts-workbench-takes-count',String(takesCount))
  },[stability,similarityBoost,seed,isSeedLocked,takesCount,isLoaded,safeSetLocalStorage])
  useEffect(()=>{
    if(!isLoaded)return
    safeSetLocalStorage('tts-workbench-preferences',JSON.stringify({style,speed,boost:useSpeakerBoost,format:outputFormat,
      normalization:applyTextNormalization,timings:withTimestamps,language,clone,dictionary,version:dictionaryVersion}))
  },[isLoaded,style,speed,useSpeakerBoost,outputFormat,applyTextNormalization,withTimestamps,language,clone,dictionary,dictionaryVersion,safeSetLocalStorage])
  useEffect(()=>{
    if(isLoaded&&isSeedLocked&&seed==='')setSeed(String(randomSeed()))
  },[isLoaded,isSeedLocked,seed])
  useEffect(()=>{
    if(isLoaded)safeSetLocalStorage('elevenlabs-global-volume',String(globalVolume))
    const audios = document.querySelectorAll('audio');
    audios.forEach((audio) => {
      audio.volume = globalVolume;
    });
    if (previewAudioRef.current) {
      previewAudioRef.current.volume = globalVolume;
    }
  }, [isLoaded,globalVolume,safeSetLocalStorage]);

  useEffect(() => {
    const handleAudioPlay = (e: Event) => {
      const target = e.target as HTMLAudioElement;
      if (target && target.tagName === 'AUDIO') {
        target.volume = globalVolume;
      }
    };
    document.addEventListener('play', handleAudioPlay, true);
    return () => {
      document.removeEventListener('play', handleAudioPlay, true);
    };
  }, [globalVolume]);

  // Automatically select a default voice for dialogue lines if none is selected
  useEffect(() => {
    if (selectedVoiceId && isDialogue) {
      setDialogueLines(prev => {
        if (prev.some(l => !l.voiceId)) {
          return prev.map(l => l.voiceId ? l : { ...l, voiceId: selectedVoiceId });
        }
        return prev;
      });
    }
  }, [selectedVoiceId,isDialogue]);

  const [isImportOpen, setIsImportOpen] = useState<boolean>(false);
  const [bulkImportText, setBulkImportText] = useState<string>('');

  useEffect(() => {
    setVoiceListLimit(80);
  }, [voiceSearch]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const refreshVersion=useRef(0)
  const refreshWorkspace=useCallback(async()=>{
    const version=++refreshVersion.current
    try {
      const [items,projects,custom]=await Promise.all([getHistoryMetadataLocal(),getProjectsLocal(),getCustomVoicesLocal()])
      if(refreshVersion.current!==version)return
      setHistoryItems(items)
      setStarredTakeIds(items.filter(i=>i.isStarred).map(i=>i.id))
      setBestTakes(Object.fromEntries(items.filter(i=>i.isBestTake&&i.groupId).map(i=>[i.groupId!,i.id])))
      setProjects(projects)
      setActiveProjectId(prev=>projects.some(x=>x.id===prev)?prev:null)
      setVoices(prev=>{
        const next=prev.filter(v=>!v.isCustom)
        return [...next,...custom.filter(v=>!next.some(x=>x.voiceId===v.voiceId)).map(v=>({...v,isCustom:true}))]
      })
    } catch {toast.error('Local history unavailable. Check your browser storage permissions.')}
  },[])
  useEffect(()=>{
    const pref=(name:string)=>read('tts-workbench-'+name)
    const legacy=pref('selected-voice-id')||''
    setGlobalVolume(validFraction(read('elevenlabs-global-volume'),1))
    setFavoriteVoices(listOf<string>('favorites',v=>typeof v==='string'))
    setSnippets(listOf<{id:string;title:string;text:string}>('snippets',v=>typeof v.title==='string'&&typeof v.text==='string'&&typeof v.id==='string'))
    setCustomTags(listOf<{tag:string;label:string}>('custom-tags',v=>typeof v.label==='string'&&typeof v.tag==='string'))
    setZenMode(pref('zen-mode')==='true')
    const zoom=Math.max(70,Math.min(150, Number(pref('zoom-level'))||100))
    setZoomLevel(zoom)
    document.documentElement.style.fontSize=zoom/100*16+'px'
    const color=pref('theme-color')
    if(color==='purple'||color==='green'||color==='blue'||color==='amber'){
      setThemeColor(color)
      document.documentElement.classList.add('theme-'+color)
    }
    const light=pref('theme-mode')==='light'
    setThemeMode(light?'light':'dark')
    document.documentElement.classList.toggle('dark',!light)
    setZeroRetention(pref('zero-retention')==='true')
    setText(pref('text') || '')
    setChunkText(pref('chunk-text')||'')
    setExpressiveVoiceId(pref('voice-expressive')||legacy)
    setChunkingVoiceId(pref('voice-chunking')||legacy)
    setDialogueVoiceId(pref('voice-dialogue')||legacy)
    setV2vVoiceId(pref('voice-v2v')||legacy)
    setTtsModelId(pref("tts-model-id")||"eleven_v4")
    setV2vModelId(pref('v2v-model-id')||'eleven_multilingual_sts_v2')
    setDialogueModelId(pref('dialogue-model-id')||'eleven_v3')
    setStability(validFraction(pref('stability'),.55))
    setSimilarityBoost(validFraction(pref('similarity'),.8))
    try {
      const options=JSON.parse(pref('preferences')||'{}')
      if(typeof options.style==='number')setStyle(Math.min(1, Math.max(0,options.style)))
      if(typeof options.speed==='number')setSpeed(Math.min(1.2,Math.max(.7,options.speed)))
      if(typeof options.boost==='boolean')setUseSpeakerBoost(options.boost)
      if(typeof options.format==='string')setOutputFormat(options.format)
      if(['on','off','auto'].includes(options.normalization))setApplyTextNormalization(options.normalization)
      if(typeof options.timings==='boolean')setWithTimestamps(options.timings)
      if(typeof options.language==='string')setLanguage(options.language)
      if(typeof options.clone==='string')setClone(options.clone)
      if(typeof options.dictionary==='string')setDictionary(options.dictionary)
      if(typeof options.version==='string')setDictionaryVersion(options.version)
    } catch {toast.warning('Using defaults for unreadable voice preferences.')}
    setSeed(pref('seed')||'')
    setIsSeedLocked(pref('seed-locked')==='true')
    setTakesCount(Math.max(1,Math.min(10,parseInt(pref('takes-count')||'',10)||1)))
    setActiveTab(ids.find(id=>id===pref('active-tab'))||'expressive')
    setActiveProjectId(pref('active-project-id')==='all'?null:pref('active-project-id'))
    const lines=listOf<DialogueLineInput>('dialogue-lines',l=>typeof l.text==='string'&&typeof l.voiceId==='string')
    if(lines.length)setDialogueLines(lines.map(l=>({...l,id:nanoid()})))
    setIsLoaded(true)
    void refreshWorkspace()
  },[refreshWorkspace])
  useEffect(()=>{
    let cancelled=false
    async function catalog(){
      setModelsLoading(!!apiKey)
      setVoicesLoading(!!apiKey)
      setSubInfo(null)
      setModels(DEFAULT_MODELS)
      let list:CustomVoice[]=DEFAULT_STATIC_VOICES
      if(apiKey) {
        const [v,m,sub]=await Promise.all([getVoices().catch(()=>null),getModels().catch(()=>null),getSubscriptionInfo().catch(()=>null)])
        if(cancelled)return
        if(v?.ok&&v.value.voices?.length)list=v.value.voices.map(voice=>({...voice,name:voice.name||voice.voiceId,voiceId:voice.voiceId})) as CustomVoice[]
        else toast.warning('Voice catalog unavailable. Showing local choices.')
        if(m?.ok&&m.value.length) setModels(m.value)
        else toast.warning('Model list unavailable. Check access before generating.')
        if(sub?.ok)setSubInfo(sub.value)
        if(v?.ok&&'partial' in v.value && v.value.partial)toast.warning('Partial voice catalog. Add a missing voice by ID.')
      }
      if(cancelled)return
      setVoices(prev=>[...list,...prev.filter(v=>v.isCustom&&!list.some(x=>x.voiceId===v.voiceId))])
      for(const set of [setExpressiveVoiceId,setDialogueVoiceId,setChunkingVoiceId,setV2vVoiceId]) set(prev=>prev||list[0]?.voiceId||'')
      setModelsLoading(false)
      setVoicesLoading(false)
    }
    void catalog()
    return ()=>{cancelled=true}
  },[apiKey])

  // Global Keyboard Hotkeys Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if(e.defaultPrevented||e.repeat||e.isComposing||document.querySelector('[role=dialog]')||showAuthModal||isCreateProjOpen)return
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){
        e.preventDefault()
        document.getElementById(activeTab==='chunking'?'longform-generate':activeTab+'-generate-btn')?.click()
        return
      }

      // Space -> Toggle play/pause of the active preview audio
      if (e.key === ' ' || e.code === 'Space') {
        const target = e.target as HTMLElement;
        const isInput = activeTab==='chunking'||!!target.closest('a,button,summary,audio,[role=slider],[role=button]')||target.tagName === 'INPUT' ||
                        target.tagName === 'TEXTAREA' ||
                        target.isContentEditable ||
                        target.tagName === 'SELECT';
        if (!isInput) {
          e.preventDefault();
          const mainAudio = activeGlobalAudioRef.current || document.querySelector('audio:not([hidden])') as HTMLAudioElement | null;
          if (mainAudio) {
            if (mainAudio.paused) {
              mainAudio.play().catch(() => {});
            } else {
              mainAudio.pause();
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeTab,showAuthModal,isCreateProjOpen]);

  // Preset loading helpers
  const applyPreset = (presetName: 'creative' | 'balanced' | 'robust') => {
    if (presetName === 'creative') {
      setStability(cap.stabilityStep===.5?0:0.35);
      setSimilarityBoost(0.75);
      setStyle(0.35);
      setUseSpeakerBoost(true);
      setSpeed(1.0);
    } else if (presetName === 'balanced') {
      setStability(0.55);
      setSimilarityBoost(0.80);
      setStyle(0.20);
      setUseSpeakerBoost(true);
      setSpeed(1.0);
    } else if (presetName === 'robust') {
      setStability(0.80);
      setSimilarityBoost(0.90);
      setStyle(0.05);
      setUseSpeakerBoost(true);
      setSpeed(1.0);
    }
    toast.success(`Preset '${presetName}' applied`);
  };

  const replicateSettings = (item: HistoryItem) => {
    if (item.type === 'sts' || item.type === 'sts-batch') {
      setV2vModelId(item.modelId);
      safeSetLocalStorage('tts-workbench-v2v-model-id', item.modelId);
    } else if (item.type==='dialogue') {
      setDialogueModelId(item.modelId)
      safeSetLocalStorage('tts-workbench-dialogue-model-id',item.modelId)
    } else {
      setTtsModelId(item.modelId);
      safeSetLocalStorage('tts-workbench-tts-model-id', item.modelId);
    }
    setSimilarityBoost(item.similarityBoost)
    setClone(item.cloneStrength===undefined?'':String(item.cloneStrength))
    setLanguage(item.languageCode||'')
    setDictionary(item.pronunciationDictionaryLocators?.[0]?.pronunciationDictionaryId||'')
    setDictionaryVersion(item.pronunciationDictionaryLocators?.[0]?.versionId||'')
    setWithTimestamps(!!item.alignment||!!item.hasAlignment)
    setStability(item.stability)
    setStyle(item.style);
    setSpeed(item.speed);
    setUseSpeakerBoost(item.useSpeakerBoost);
    setOutputFormat(item.outputFormat);
    setApplyTextNormalization(item.applyTextNormalization as 'auto' | 'on' | 'off');
    if (item.seed !== null) {
      setSeed(item.seed.toString());
      setIsSeedLocked(true);
    } else {
      setSeed('');
      setIsSeedLocked(false);
    }

    if (item.type === 'dialogue') {
      if (item.dialogueLines) {
        setDialogueLines(item.dialogueLines.map(line => ({ ...line, id: generateId() })));
      }
      setDialogueVoiceId(item.voiceId);
      safeSetLocalStorage('tts-workbench-voice-dialogue', item.voiceId);
      setActiveTab('dialogue');
      toast.success('Dialogue settings and rows replicated from history!');
    } else if (item.type === 'chunked') {
      setChunkingVoiceId(item.voiceId);
      safeSetLocalStorage('tts-workbench-voice-chunking', item.voiceId);


      setChunkText(item.chunkText||item.chunks?.join('\n')||item.text)
      setInitialJobId(item.groupId||null)
      setTransferId(v=>v+1)
      setActiveTab('chunking')
      toast.info('Opening long form…')

    } else if (item.type === 'sts') {
      setV2vVoiceId(item.voiceId);
      safeSetLocalStorage('tts-workbench-voice-v2v', item.voiceId);
      setActiveTab('voice2voice');
      toast.success('Voice-to-Voice settings replicated from history!');
    } else {
      setExpressiveVoiceId(item.voiceId);
      safeSetLocalStorage('tts-workbench-voice-expressive', item.voiceId);
      setText(item.text);
      setActiveTab('expressive');
      toast.success(`TTS text, seed (${item.seed ?? 'N/A'}), and settings replicated!`);
    }
  };

  // Cursor-aware insertion of emotional tags
  const insertTag = (tag: string) => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;

    const currentText = text;
    const newText = currentText.substring(0, start) + ' ' + tag + ' ' + currentText.substring(start);

    setText(newText);

    // Reset cursor position
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + tag.length + 2, start + tag.length + 2);
    }, 10);
  };

  // Star/Favorite toggle
  const toggleFavorite = (id: string) => {
    let nextFavs = [...favoriteVoices];
    if (nextFavs.includes(id)) {
      nextFavs = nextFavs.filter(f => f !== id);
    } else {
      nextFavs.push(id);
    }
    setFavoriteVoices(nextFavs);
    safeSetLocalStorage('tts-workbench-favorites', JSON.stringify(nextFavs));
  };

  // Preview Voice Sample
  const handleVoicePreview = (previewUrl: string | undefined, id: string) => {
    if (!previewUrl) {
      toast.error('Voice preview not available');
      return;
    }

    if (previewingVoiceId === id) {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      setPreviewingVoiceId(null);
      return;
    }

    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }

    const audio = new Audio(previewUrl);
    audio.volume = globalVolume;
    previewAudioRef.current = audio;
    audio.play();
    setPreviewingVoiceId(id);

    audio.onended = () => {
      setPreviewingVoiceId(null);
    };
  };

  // Generate main TTS

  const revision=useRef(apiKey)
  useEffect(()=>{revision.current=apiKey},[apiKey])
  const script=isDialogue ? dialogueLines.map(l=>l.text).join('') : text
  const charCount=Array.from(script).length
  const limit=isDialogue?cap.maxDialogueCharacters:cap.maxCharacters
  const count=isSeedLocked||isDialogue?1:takesCount
  const estimate=estimateCredits(script,selectedModelId,model)
  const total=estimate===null?null:estimate*count
  const isSts=activeTab==='voice2voice'
  const voice=voices.find(v=>v.voiceId===selectedVoiceId)
  const unsupportedFormat=!cap.outputFormats.includes(outputFormat)
  const configIssue=missingModel?'Choose a model available for this mode.':
    unsupportedFormat?'Choose a compatible output format.':
    !isDialogue&&!voice?'Choose a voice available in this account.':
    isSts?'':
    seed!==''&&(!/^\d+$/.test(seed)||Number(seed)>4294967295)?'Seed must be an integer from 0 to 4294967295.':
    cap.languageCode && language && !/^[a-z]{2,3}$/.test(language)?'Enter a two- or three-letter language code.':
    cap.cloneStrength && clone!=='' && !(+clone>=0&&+clone<=1)?'Clone strength must be from 0 to 1.':
    cap.dictionaries && !!dictionary.trim()!==!!dictionaryVersion.trim()?'Both dictionary and version IDs are required.':''
  const blocked=configIssue || (limit && charCount>limit?'Script exceeds this request limit. Split it before generating.':
    isDialogue && new Set(dialogueLines.map(l=>l.voiceId)).size>10 ? 'Use at most 10 voices.':
    creditCap!==''&&(total===null||!(+creditCap>0)||total>+creditCap)?'Estimated total exceeds your limit or price is unknown.':'')
  const unavailable=busy||isApiKeyMissing||rateLimitSeconds>0||modelsLoading||voicesLoading
  const effectiveStability=cap.stabilityStep===.5?Math.round(stability*2)/2:stability
  const settings:Omit<TtsWorkbenchRequest,'text'>={
    expectedRevision:apiKey||undefined,enableLogging:zeroRetention&&!isSts?false:undefined,modelId:selectedModelId,model,voiceId:selectedVoiceId,stability:effectiveStability,similarityBoost,style,speed,
    useSpeakerBoost,outputFormat,applyTextNormalization,seed:seed===''?null:Number(seed),
    withTimestamps:cap.alignment&&withTimestamps,
    languageCode:cap.languageCode&&language?language:undefined,
    cloneStrength:cap.cloneStrength&&clone!==''?Number(clone):undefined,
    pronunciationDictionaryLocators:cap.dictionaries&&dictionary.trim()?
      [{pronunciationDictionaryId:dictionary.trim(),versionId:dictionaryVersion.trim()}]:undefined
  }
  const inputFor=(type:RenderInput['type'], text:string, voiceId:string):RenderInput=>({
    type,text,voiceId,zeroRetention:!isSts&&zeroRetention,voiceName:voices.find(v=>v.voiceId===voiceId)?.name||voiceId,modelId:selectedModelId,seed:null,
    stability:effectiveStability,similarityBoost,style,speed,useSpeakerBoost,outputFormat,applyTextNormalization,
    projectId:activeProjectId,languageCode:settings.languageCode,cloneStrength:settings.cloneStrength,
    pronunciationDictionaryLocators:settings.pronunciationDictionaryLocators
  })
  const render=async(input: RenderInput, submit: Parameters<typeof submitRender>[1]):Promise<Rendered>=>{
    if(!apiKey||revision.current!==apiKey)throw Error('API session changed. Check your key before continuing.')
    if(Number(read('workbench:cooldown'))>Date.now())throw Error('Rate limited. Please wait.')
    const {item,blob,saved}=await submitRender(input,submit,handleApiError)
    if(saved) {
      item.hasAlignment=!!(item.alignment||item.normalizedAlignment)
      delete item.alignment
      delete item.normalizedAlignment
      setHistoryItems(prev=>[item,...prev.filter(i=>i.id!==item.id)])
    }
    else {
      downloadBlob(blob,item.filename)
      toast.error('Storage full or unavailable. Check your download before leaving. Queue stopped.',{duration:Infinity})
    }
    setSessionStats(prev=>({charactersUsed:prev.charactersUsed+input.text.length,generationsCount:prev.generationsCount+1}))
    if(!mounted.current)throw Error('Editor closed.')
    const audioUrl=URL.createObjectURL(blob)
    retained.current.add(audioUrl)
    return {...item,saved,audioUrl}
  }
  const handleGenerate=async()=>{
    if(busyRef.current||unavailable||blocked||!script.trim())return
    if(isDialogue&&dialogueLines.some(l=>!l.voiceId||!l.text.trim()))return toast.error('Each line needs a voice and text.')
    if((count>1||total===null||charCount>5000)&&!confirm('Send '+count+' request(s) to ElevenLabs? '+(total===null?'Cost unknown.':'Estimated '+total+' credits. Actual charges may vary.')))return
    busyRef.current=true
    setIsGenerating(true)
    setCurrentTakesResults([])
    setCurrentResult(null)
    const groupId=count>1?nanoid():null
    let spent=0
    isSkippingItemRef.current=false
    try {
      for(let i=0;i<count;i++){
        if(isSkippingItemRef.current)break
        if(creditCap && (estimate===null||spent+estimate>+creditCap))throw Error('Stopped at your estimated credit limit.')
        const nextSeed=i===0&&seed!==''?Number(seed):randomSeed()
        if(isSeedLocked&&!seed)setSeed(String(nextSeed))
        const lines=dialogueLines.map(({text,voiceId})=>({text,voiceId}))
        const input=inputFor(isDialogue?'dialogue':'tts',isDialogue?lines.map(l=>l.text).join('\n'):text,isDialogue?lines[0].voiceId:selectedVoiceId)
        if(isDialogue){input.dialogueLines=lines;input.voiceName=Array.from(new Set(lines.map(l=>voices.find(v=>v.voiceId===l.voiceId)?.name||l.voiceId))).join(', ')}
        const result=await render({...input,groupId,takeNumber:i+1,seed:nextSeed},()=>isDialogue?
          createDialogueWorkbench({...settings,inputs:lines,seed:nextSeed}):
          generateSpeechWorkbench({...settings,text,seed:nextSeed}))
        spent+=result.characterCost??estimate??0
        setCurrentResult(result)
        if(groupId)setCurrentTakesResults(prev=>[...prev,result])
        if(!result.saved)break
      }
    } catch(e){toast.error(errorMessage(e),{duration:10000})}
    finally{busyRef.current=false;setIsGenerating(false)}
  }
  const preflight=<div className="space-y-2 text-xs text-zinc-400">
    <div className="flex items-center flex-wrap gap-2">
      <span>{charCount.toLocaleString()} characters × {count} · {total===null?'Price unknown':'≈ '+total.toLocaleString()+' credits'}</span>
      <Input aria-label="Estimated credit limit" type="number" min="1" placeholder="Credit limit" value={creditCap} className="w-32 h-8 text-xs" onChange={e=>setCreditCap(e.target.value)}/>
      {!isDialogue && !!text && <Button variant="link" size="sm" onClick={()=>{
        setChunkText(text);setInitialJobId(null);setTransferId(i=>i+1);setChunkingVoiceId(selectedVoiceId);setActiveTab('chunking')
      }}>Send to Long form</Button>}
    </div>
    <p>Limit checks the estimate per run. Voice and plan charges can vary.</p>
    {charCount>1500&&<p className="text-amber-400">For longer recordings, use Long form. A single large response may exceed your host’s limits after billing.</p>}
    {blocked&&<p role="alert" className="text-amber-400">{blocked}</p>}
    {isGenerating&&count>1&&<Button size="sm" variant="outline" onClick={()=>{isSkippingItemRef.current=true}}>Stop after current take</Button>}
  </div>

  const addDialogueLine = () => {
    setDialogueLines([...dialogueLines, { id: generateId(), text: '', voiceId: selectedVoiceId }]);
  };

  const removeDialogueLine = (index: number) => {
    if (dialogueLines.length <= 1) return;
    const lines = [...dialogueLines];
    lines.splice(index, 1);
    setDialogueLines(lines);
  };

  const duplicateDialogueLine = (index: number) => {
    const lines = [...dialogueLines];
    const duplicatedLine = { ...lines[index], id: generateId() };
    lines.splice(index + 1, 0, duplicatedLine);
    setDialogueLines(lines);
  };

  const updateDialogueLine = (index: number, key: keyof DialogueLineInput, val: string) => {
    const lines = [...dialogueLines];
    lines[index] = { ...lines[index], [key]: val };
    setDialogueLines(lines);
  };

  // Voice-to-Voice (Speech-to-Speech) Audio Recording & Processing
  const startRecording = async () => {
    if(mediaRecorderRef.current || recordingRequested.current)return
    recordingRequested.current=true
    const token=++sourceVersion.current
    let mic:MediaStream|undefined
    audioChunksRef.current = [];
    setRecordingTime(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mic=stream
      if(token!==sourceVersion.current || !mounted.current){stream.getTracks().forEach(t=>t.stop());return}
      const mediaRecorder = new MediaRecorder(stream);
      const began=Date.now()
      let bytes=0
      mediaRecorderRef.current = mediaRecorder;

      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          bytes+=event.data.size
          audioChunksRef.current.push(event.data);
          if(mediaRecorder.state==='recording' && (bytes>=9*1024*1024||Date.now()-began>=300000)){
            mediaRecorder.stop()
            toast.info('Recording stopped at the size or five-minute limit.')
          }
        }
      };

      mediaRecorder.onstop = async () => {
        if(recordingTimerRef.current)clearInterval(recordingTimerRef.current)
        mediaRecorderRef.current=null
        setIsRecording(false)
        const audioBlob=new Blob(audioChunksRef.current,{type:mediaRecorder.mimeType||'audio/webm'})
        audioChunksRef.current=[]
        stream.getTracks().forEach(track=>track.stop())
        if(token!==sourceVersion.current || !mounted.current)return
        if(!audioBlob.size){toast.error('Recording was empty.');return}
        if(audioBlob.size>10*1024*1024){toast.error('Recording exceeds 10 MB. Record a shorter clip.');return}
        sourceMime.current=audioBlob.type
        setStsSourceAudioBase64(null)

        if (stsSourceAudioUrl && stsSourceAudioUrl.startsWith('blob:')) {
          URL.revokeObjectURL(stsSourceAudioUrl);
        }

        const url = URL.createObjectURL(audioBlob);
        setStsSourceAudioUrl(url);
        setStsFileName('Microphone Recording');
        setStsFileType('MIC');
        setStsFileSizeFormatted(formatBytes(audioBlob.size));

        try{
          const data=await blobString(audioBlob)
          if(mounted.current&&token===sourceVersion.current)setStsSourceAudioBase64(data)
        }catch{toast.error('Unable to read recording.')}
      };
      mediaRecorder.onerror=()=>{
        mic?.getTracks().forEach(t=>t.stop())
        toast.error('Recording interrupted. Check the clip before sending.')
      }
      mediaRecorder.start(1000);
      setIsRecording(true);

      recordingTimerRef.current = setInterval(() => {
        setRecordingTime((prev) => prev + 1);
      }, 1000);

      toast.info('Recording started...');
    } catch {
      mic?.getTracks().forEach(t=>t.stop())
      mediaRecorderRef.current=null
      toast.error('Failed to access microphone. Please check browser permissions.');
    }finally{recordingRequested.current=false}
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state==='recording' && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      if (recordingTimerRef.current) {
        clearInterval(recordingTimerRef.current);
      }
      toast.success('Recording stopped. Audio captured.');
    }
  };

  const processStsAudioFile = (file: File) => {
    if (!file) return;

    const isAudioType = file.type.startsWith('audio/') ||
      /\.(mp3|wav|m4a|aac|ogg|flac|webm|opus)$/i.test(file.name);

    if (!isAudioType) {
      toast.error(`"${file.name}" is not a supported audio file. Please upload MP3, WAV, M4A, AAC, OGG, FLAC, or WEBM.`);
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      toast.error(`Audio file "${file.name}" exceeds 10MB limit (${formatBytes(file.size)}).`);
      return;
    }

    if (stsSourceAudioUrl && stsSourceAudioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(stsSourceAudioUrl);
    }

    const url = URL.createObjectURL(file);
    setStsSourceAudioUrl(url);

    setStsFileName(file.name);
    setStsFileSizeFormatted(formatBytes(file.size));
    const extMatch = file.name.match(/\.([0-9a-z]+)$/i);
    setStsFileType(extMatch ? extMatch[1].toUpperCase() : 'AUDIO');

    sourceMime.current=file.type
    setStsSourceAudioBase64(null)
    const token=++sourceVersion.current
    void blobString(file).then(data=>{if(mounted.current&&token===sourceVersion.current)setStsSourceAudioBase64(data)}).catch(()=>toast.error('Unable to read audio.'))

  };

  const handleStsFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processStsAudioFile(file);
  };

  const handleStsDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingStsFile) setIsDraggingStsFile(true);
  };

  const handleStsDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDraggingStsFile(false);
    }
  };

  const handleStsDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingStsFile(false);

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      if (e.dataTransfer.files.length > 1) {
        if (stsMode !== 'batch') {
          setStsMode('batch');
        }
        processBatchAudioFiles(e.dataTransfer.files);
      } else {
        if (stsMode === 'batch') {
          processBatchAudioFiles(e.dataTransfer.files);
        } else {
          processStsAudioFile(e.dataTransfer.files[0]);
        }
      }
    }
  };

  const sourceVersion=useRef(0)
  const handleClearStsSource = () => {
    sourceVersion.current++
    if (stsSourceAudioUrl && stsSourceAudioUrl.startsWith('blob:')) {
      URL.revokeObjectURL(stsSourceAudioUrl);
    }
    setStsSourceAudioUrl(null);
    setStsSourceAudioBase64(null);
    setStsFileName(null);
    setStsFileSizeFormatted(null);
    setStsFileType(null);
  };

  const processBatchAudioFiles = (files: FileList | File[]) => {
    const validFiles: File[] = Array.from(files).filter(file => {
      if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|aac|ogg|flac|webm)$/i.test(file.name)) {
        toast.error(`Skipped "${file.name}": Unsupported format.`);
        return false;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(`Skipped "${file.name}": Exceeds 10MB limit.`);
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    if (stsBatchItems.length + validFiles.length > 30) {
      toast.warning('Batch size capped at 30 items max.');
    }

    const filesToProcess = validFiles.slice(0, 30 - stsBatchItems.length);

    const additions:StsBatchItem[]=filesToProcess.map(file=>({
      id:nanoid(),file,sourceUrl:URL.createObjectURL(file),fileName:file.name,fileSizeFormatted:formatBytes(file.size),
      fileType:file.name.split('.').pop()?.toUpperCase()||'Audio',status:'pending',selectedForZip:true,
    }))
    setStsBatchItems(prev=>[...prev,...additions])
  };

  const handleStsBatchFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processBatchAudioFiles(e.target.files);
    }
  };

  const handleRemoveBatchItem = (id: string) => {
    setStsBatchItems(prev => {
      const item = prev.find(it => it.id === id);
      if (item?.sourceUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(item.sourceUrl);
      }
      return prev.filter(it => it.id !== id);
    });
  };

  const handleClearAllBatchItems = () => {
    stsBatchItems.forEach(it => {
      if (it.sourceUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(it.sourceUrl);
      }
    });
    setStsBatchItems([]);
  };

  const handleToggleSelectAllZip = (checked: boolean) => {
    setStsBatchItems(prev => prev.map(it => ({ ...it, selectedForZip: checked })));
  };

  const handleToggleSelectItemZip = (id: string) => {
    setStsBatchItems(prev => prev.map(it => (it.id === id ? { ...it, selectedForZip: !it.selectedForZip } : it)));
  };

  const handleToggleApproved = (id: string) => {
    setStsBatchItems(prev => prev.map(it => (it.id === id ? { ...it, approved: !it.approved } : it)));
  };


  const handleSkipCurrentBatchItem=()=>{ isSkippingItemRef.current=true; toast.info('Stopping after the current file.') }
  const convert=async(name:string,voiceId:string,base64:string,mime:string)=>{
    const input=inputFor('sts','Voice change · '+name,voiceId)
    const result=await render(input,async()=>{
      const res=await generateSpeechToSpeech({model,expectedRevision:apiKey||undefined,audioBase64:base64,inputMimeType:mime||undefined,voiceId,
        modelId:selectedModelId,stability,similarityBoost,style,useSpeakerBoost,outputFormat,removeBackgroundNoise})
      if(!res.ok)return res
      const stem=name.replace(/\.[^.]+$/,'').replace(/[^a-z0-9_ -]/gi,'_').slice(0,100)||'voice'
      return {...res,value:{...res.value,filename:stem+'_v2v.'+res.value.filename.split('.').pop()}}
    })
    return result
  }
  const runBatch=async(only?:string)=>{
    if(unavailable||busyRef.current||configIssue)return
    const queue=stsBatchItems.filter(t=>only?t.id===only:t.status!=='success')
    if(!queue.length)return
    if(!confirm('Convert '+queue.length+' file(s)? ElevenLabs charges by audio duration. Exact credits unknown.'))return
    busyRef.current=true
    isSkippingItemRef.current=false
    if(only)setRegeneratingItemId(only)
    else setIsProcessingBatch(true)
    try{
      for(const item of queue){
        if(isSkippingItemRef.current)break
        setCurrentBatchIndex(stsBatchItems.indexOf(item))
        const patch=(changes:Partial<StsBatchItem>)=>setStsBatchItems(prev=>prev.map(t=>t.id===item.id?{...t,...changes}:t))
        patch({status:'processing',errorMsg:undefined})
        try{
          const result=await convert(item.fileName,item.overrideVoiceId||selectedVoiceId,await blobString(item.file),item.file.type)
          patch({status:'success',result,approved:false})
          if(!result.saved)break
        } catch(e){
          patch({status:item.result?'success':'error',errorMsg:errorMessage(e)})
          throw e
        }
      }
    }catch(e){toast.error(errorMessage(e))}
    finally{setIsProcessingBatch(false);setRegeneratingItemId(null);setCurrentBatchIndex(-1);busyRef.current=false}
  }
  const handleProcessBatch=()=>runBatch()
  const handleRegenerateBatchItem=(id:string)=>runBatch(id)

  const handleDownloadBatchZip = async () => {
    const targets = stsBatchItems.filter(it => it.selectedForZip && it.status === 'success' && it.result);
    if (targets.length === 0) {
      toast.error('No successful files selected for ZIP download.');
      return;
    }

    const zip = new JSZip();
    const folder = zip.folder('v2v_converted_audio');

    if(targets.reduce((sum,t)=>sum+(t.result?.sizeBytes||0),0)>128*1024*1024)return toast.warning('Select a smaller set for ZIP (128 MB per archive).')
    try{
      for(const [index,item] of targets.entries()){
        const result=item.result!
        const response=await fetch(result.audioUrl)
        if(!response.ok)throw Error('Missing audio')
        folder?.file((index+1)+'-'+result.filename,await response.blob())
      }
      downloadBlob(await zip.generateAsync({type:'blob'}),'voice-changer.zip')
    }catch{toast.error('Could not package every selected file. Download individually.')}
  }

  const handleGenerateSTS=async()=>{
    if(!stsSourceAudioBase64||busyRef.current||unavailable||configIssue)return
    busyRef.current=true
    setIsConvertingSTS(true)
    try{
      const result=await convert(stsFileName||'recording',selectedVoiceId,stsSourceAudioBase64,sourceMime.current)
      setCurrentResult(result)
    }catch(e){toast.error(errorMessage(e))}
    finally{busyRef.current=false;setIsConvertingSTS(false)}
  }

  // Group history items by session/batch groupId
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const groupHistoryItems = (items: HistoryItem[]): any[] => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const grouped: any[] = [];
    const groupMap = new Map<string, HistoryItem[]>();

    for (const item of items) {
      if (item.groupId && item.type==='tts') {
        if (!groupMap.has(item.groupId)) {
          groupMap.set(item.groupId, []);
        }
        groupMap.get(item.groupId)!.push(item);
      } else {
        grouped.push({
          id: item.id,
          isGroup: false,
          groupId: null,
          items: [item],
          type: item.type,
          text: item.text,
          voiceName: item.voiceName,
          createdAt: item.createdAt
        });
      }
    }

    groupMap.forEach((groupItems, gId) => {
      // Sort oldest take first (Take 1, Take 2, etc)
      groupItems.sort((a, b) => (a.takeNumber || 0) - (b.takeNumber || 0));

      const newest = [...groupItems].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];

      grouped.push({
        id: gId,
        isGroup: true,
        groupId: gId,
        items: groupItems,
        type: newest.type,
        text: newest.text,
        voiceName: newest.voiceName,
        createdAt: newest.createdAt
      });
    });

    grouped.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return grouped;
  };

  // Select best take in group, saving choice to IndexedDB

  const handleSelectBestTake=async(groupId:string,takeId:string)=>{
    try{await selectBestTakeLocal(groupId,takeId);await refreshWorkspace()}catch(e){toast.error(errorMessage(e))}
  }
  const removeTakes=async(items:HistoryItem[])=>{
    if(!items.length||!confirm('Delete '+items.length+' local recording(s)? This cannot be undone.'))return
    try {
      await deleteGenerationsLocal(items.map(i=>i.id))
      const gone=(id:string)=>items.some(i=>i.id===id)
      setAssemblyQueue(old=>old.filter(i=>!gone(i.id)))
      setCurrentTakesResults(old=>old.filter(i=>!gone(i.id)))
      setCurrentResult(old=>old&&gone(old.id)?null:old)
      await refreshWorkspace()
    } catch(e){toast.error(errorMessage(e))}
  }
  const handleDeleteHistoryGroup=(group:{items:HistoryItem[]})=>removeTakes(group.items)
  const handleClearRejects=(group:{groupId:string;items:HistoryItem[]})=>{
    const keep=bestTakes[group.groupId]||group.items[0]?.id
    return removeTakes(group.items.filter(i=>i.id!==keep&&!i.isStarred&&!i.isBestTake))
  }
  const handleDeleteHistoryItem=(id:string)=>removeTakes(historyItems.filter(i=>i.id===id))
  const triggerBrowserDownload=(name:string,url:string)=>{
    const a=document.createElement('a')
    a.href=url
    a.download=name
    a.click()
  }

  const handleCreateProject = async (name: string, description?: string) => {
    if (!name.trim()) return;
    const newProj: ClientProject = {
      id: 'proj_' + Math.random().toString(36).substring(2, 11),
      name: name.trim(),
      description: description?.trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    try {
      await saveProjectLocal(newProj);
      setProjects(prev => [newProj, ...prev]);
      setActiveProjectId(newProj.id);
      safeSetLocalStorage('tts-workbench-active-project-id', newProj.id);
      toast.success(`Project "${name}" saved here. Use Storage & backup → Export project to take it with you.`);
    } catch (e) {
      console.error('Failed to create project:', e);
      toast.error('Failed to create project');
    }
  };

  // Delete workspace project
  const handleDeleteProject=async(projectId:string)=>{
    if(!confirm('Remove the project? Recordings will remain in History.'))return
    try{
      await deleteProjectLocal(projectId)
      setActiveProjectId(null)
      safeSetLocalStorage('tts-workbench-active-project-id','all')
      await refreshWorkspace()
    } catch(e){toast.error(errorMessage(e))}
  }
  const handleMergeAudio=async()=>{
    setIsMergingAudio(true)
    try{
      const data=await assemble(assemblyQueue,assemblyPauseMs)
      downloadBlob(data,'assembly.wav')
    }catch(e){toast.error(errorMessage(e))}
    finally{setIsMergingAudio(false)}
  }

  const deleteCustomVoice = async (voiceIdToDelete: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm('Remove this custom voice from your saved list?')) {
      setVoices(prev => prev.filter(v => v.voiceId !== voiceIdToDelete));
      try {
        await deleteCustomVoiceLocal(voiceIdToDelete);
      } catch (err) {
        console.error('Failed to delete custom voice:', err);
      }
      if (selectedVoiceId === voiceIdToDelete) {
        setSelectedVoiceId('');
      }
      toast.success('Custom voice removed from saved memory.');
    }
  };

  // Execute bulk import of Voice IDs
  const executeBulkImport = async () => {
    const rawIds = bulkImportText.split(/[\n,;\s]+/).map(s => s.trim()).filter(Boolean);
    const validIds = rawIds.filter(id => /^[a-zA-Z0-9_-]{15,35}$/.test(id));

    if (validIds.length === 0) {
      toast.error('No valid ElevenLabs Voice IDs found. Ensure they are 15-35 characters long.');
      return;
    }

    const voicesToImport: CustomVoice[] = validIds.map(id => ({
      voiceId: id,
      name: `Imported (${id.substring(0, 5)}...)`,
      labels: { gender: 'custom', accent: 'bulk' },
      isCustom: true
    }));

    try {
      await saveCustomVoicesBulkLocal(voicesToImport);
      setVoices(prev => {
        const merged = [...prev];
        for (const nv of voicesToImport) {
          if (!merged.some(v => v.voiceId === nv.voiceId)) {
            merged.push(nv);
          }
        }
        return merged;
      });
      toast.success(`Successfully imported ${voicesToImport.length} custom voices to browser DB!`);
      setBulkImportText('');
      setIsImportOpen(false);
    } catch (err) {
      console.error('Failed to bulk import voices:', err);
      toast.error('Failed to import voices into database.');
    }
  };

  // Export custom voices as JSON file
  const handleExportVoices = async () => {
    try {
      const list = await getCustomVoicesLocal();
      if (list.length === 0) {
        toast.info('No custom voices in memory to export.');
        return;
      }
      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(list, null, 2));
      const dlAnchorElem = document.createElement('a');
      dlAnchorElem.setAttribute("href", dataStr);
      dlAnchorElem.setAttribute("download", "elevenlabs-custom-voices.json");
      dlAnchorElem.click();
      toast.success('Successfully exported custom voices list.');
    } catch (err) {
      console.error('Failed to export custom voices:', err);
      toast.error('Failed to compile export file.');
    }
  };

  // Wipe all custom voices from memory
  const handleClearCustomVoices = async () => {
    if (confirm('Are you sure you want to delete ALL custom voices from browser storage? This cannot be undone.')) {
      try {
        await clearCustomVoicesLocal();
        setVoices(prev => prev.filter(v => !v.isCustom));
        const remaining = voices.filter(v => !v.isCustom);
        if (!remaining.some(v => v.voiceId === selectedVoiceId)) {
          setSelectedVoiceId(remaining[0]?.voiceId || '');
        }
        toast.success('All custom voices deleted from browser storage.');
      } catch (err) {
        console.error('Failed to clear custom voices:', err);
        toast.error('Failed to clear voices.');
      }
    }
  };

  // Copy text helper
  const handleCopyText = (id: string, textToCopy: string) => {
    navigator.clipboard.writeText(textToCopy);
    setCopiedId(id);
    toast.success('Text copied to clipboard');
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Save current script text as a snippet template
  const saveSnippet = () => {
    if (!text.trim()) {
      toast.error('Script text is empty');
      return;
    }
    const title = prompt('Enter a short title for this text template:');
    if (!title) return;

    const newSnippet = {
      id: 'snip_' + Math.random().toString(36).substring(2, 9),
      title: title.trim(),
      text: text.trim()
    };
    const updated = [...snippets, newSnippet];
    setSnippets(updated);
    safeSetLocalStorage('tts-workbench-snippets', JSON.stringify(updated));
    toast.success(`Snippet "${title}" saved!`);
  };

  // Delete snippet from library
  const deleteSnippet = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = snippets.filter(s => s.id !== id);
    setSnippets(updated);
    safeSetLocalStorage('tts-workbench-snippets', JSON.stringify(updated));
    toast.success('Snippet deleted');
  };

  // Save custom emotional steering tag
  const saveCustomTag = () => {
    if (!newTagLabel.trim() || !newTagPrompt.trim()) {
      toast.error('Please enter both a label and a prompt.');
      return;
    }

    // Ensure tag is wrapped in brackets
    let tag = newTagPrompt.trim();
    if (!tag.startsWith('[')) tag = '[' + tag;
    if (!tag.endsWith(']')) tag = tag + ']';

    // Check if tag already exists in custom tags
    if (customTags.some(t => t.tag.toLowerCase() === tag.toLowerCase())) {
      toast.error('A custom tag with this steering prompt already exists.');
      return;
    }

    // Check if tag already exists in standard tags
    if (EMOTION_TAGS.some(t => t.tag.toLowerCase() === tag.toLowerCase())) {
      toast.error('A standard tag with this steering prompt already exists.');
      return;
    }

    const newTag = {
      label: newTagLabel.trim(),
      tag
    };

    const updated = [...customTags, newTag];
    setCustomTags(updated);
    safeSetLocalStorage('tts-workbench-custom-tags', JSON.stringify(updated));
    setNewTagLabel('');
    setNewTagPrompt('');
    setIsAddingTag(false);
    toast.success('Custom steering tag saved!');
  };

  // Delete custom emotional steering tag
  const deleteCustomTag = (tag: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customTags.filter(t => t.tag !== tag);
    setCustomTags(updated);
    safeSetLocalStorage('tts-workbench-custom-tags', JSON.stringify(updated));
    toast.info('Custom steering tag deleted.');
  };

  // Toggle Zen Mode to hide descriptions
  const toggleZenMode = (checked: boolean) => {
    setZenMode(checked);
    safeSetLocalStorage('tts-workbench-zen-mode', JSON.stringify(checked));
    toast.info(checked ? 'Zen Mode activated' : 'Zen Mode deactivated');
  };

  const handleZoomChange = (level: number) => {
    const clamped = Math.max(80, Math.min(130, level));
    setZoomLevel(clamped);
    safeSetLocalStorage('tts-workbench-zoom-level', clamped.toString());
    document.documentElement.style.fontSize = `${(clamped / 100) * 16}px`;
  };

  const applyThemeColor = (color: 'zinc' | 'purple' | 'green' | 'blue' | 'amber') => {
    setThemeColor(color);
    safeSetLocalStorage('tts-workbench-theme-color', color);
    const html = document.documentElement;
    html.classList.remove('theme-purple', 'theme-green', 'theme-blue', 'theme-amber');
    if (color !== 'zinc') {
      html.classList.add(`theme-${color}`);
    }
    toast.success(`Theme: ${color === 'zinc' ? 'Default' : color}`);
  };

  const toggleThemeMode = () => {
    const nextMode = themeMode === 'dark' ? 'light' : 'dark';
    setThemeMode(nextMode);
    setTheme(nextMode)
    safeSetLocalStorage('tts-workbench-theme-mode', nextMode);
    const html = document.documentElement;
    if (nextMode === 'dark') {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }
    toast.success(`Mode: ${nextMode === 'dark' ? 'Dark' : 'Light'}`);
  };

  const toggleStarredTake=async(id:string)=>{
    try{setStarredTakeIds(await toggleStarLocal(id));await refreshWorkspace()}catch(e){toast.error(errorMessage(e))}
  }

  const filteredVoices = voices.filter(v => {
    const matchesSearch = v.name?.toLowerCase().includes(voiceSearch.toLowerCase()) ||
      v.voiceId.toLowerCase() === voiceSearch.toLowerCase() ||
      v.labels?.accent?.toLowerCase().includes(voiceSearch.toLowerCase()) ||
      v.labels?.gender?.toLowerCase().includes(voiceSearch.toLowerCase());
    const matchesFavorite = !showFavoritesOnly || favoriteVoices.includes(v.voiceId);
    return matchesSearch && matchesFavorite;
  });

  const displayedVoices = filteredVoices.slice(0, voiceListLimit);

  const getDialogueLineVoices = (currentVoiceId: string) => {
    const list = voices.filter(v => v.isCustom || favoriteVoices.includes(v.voiceId) || v.voiceId === currentVoiceId);

    if (list.length < 30) {
      const standardPad = voices.filter(v => !v.isCustom && !favoriteVoices.includes(v.voiceId)).slice(0, 50);
      const merged = [...list];
      for (const sv of standardPad) {
        if (!merged.some(v => v.voiceId === sv.voiceId)) {
          merged.push(sv);
        }
      }
      return merged;
    }
    return list;
  };

  const displayedHistory = activeProjectId
    ? historyItems.filter(item => item.projectId === activeProjectId)
    : historyItems;

  const availableClips = displayedHistory.filter(h => h.type!=='sts-batch'&&h.sizeBytes>0)
  const matchedHistory=displayedHistory.filter(i=>[i.text,i.modelId,i.voiceName,i.requestId,i.filename].join(' ').toLowerCase().includes(historySearch.trim().toLowerCase()))
  const historyGroups=activeTab==='history'?groupHistoryItems(matchedHistory):[]
  const project=projects.find(p=>p.id===activeProjectId)
  const saveSequence=async()=>{
    if(!project)return
    try{
      if(project.assembly?.ids.length&&!confirm('Replace the saved sequence? Original recordings will be kept.'))return
      await updateAssemblyLocal(project.id,{ids:assemblyQueue.map(i=>i.id),pauseMs:assemblyPauseMs},project.assembly)
      await refreshWorkspace()
      toast.success('Sequence saved. Project backups include this order and pause.')
    }catch(e){toast.error(errorMessage(e))}
  }
  const openSequence=()=>{
    if(!project?.assembly)return
    if(assemblyQueue.length&&!confirm('Replace the current queue with your saved sequence?'))return
    const index=new Map(displayedHistory.map(i=>[i.id,i]))
    if(project.assembly.ids.some(id=>!index.has(id)))return toast.error('Missing recordings. Restore a backup before opening.')
    setAssemblyQueue(project.assembly.ids.map(id=>index.get(id)!))
    setAssemblyPauseMs(project.assembly.pauseMs)
  }
  const projectControl=(
            <div className="flex items-center justify-between gap-2 border rounded-lg p-1 text-xs min-w-0 max-w-full">
              <div className="flex items-center gap-1.5 font-medium text-zinc-300 pl-1 shrink-0">
                <FolderOpen className="h-4 w-4 text-purple-400" />
                <span className="font-semibold text-xs text-zinc-200 hidden sm:inline">Project</span>
              </div>
              <div className="flex items-center gap-1.5 flex-1 min-w-0 justify-end">
                <Select
                  disabled={busy||longBusy} value={activeProjectId || 'all'}
                  onValueChange={(val) => {
                    const nextVal = val === 'all' ? null : val;
                    setActiveProjectId(nextVal);
                    safeSetLocalStorage('tts-workbench-active-project-id', val);
                  }}
                >
                  <SelectTrigger aria-label="Active project" className="bg-zinc-900 border-zinc-850 text-xs h-8 px-2 py-0 w-36 max-w-[150px] truncate">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                    <SelectItem value="all" className="text-xs">All Projects</SelectItem>
                    {projects.map(p => (
                      <SelectItem key={p.id} value={p.id} className="text-xs">
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => {
                    setNewProjName('');
                    setNewProjDesc('');
                    setIsCreateProjOpen(true);
                  }}
                  className="h-7 w-7 text-zinc-400 hover:text-white hover:bg-zinc-800/40 rounded-md shrink-0"
                  disabled={busy||longBusy} title="Create new project"
                >
                  <Plus className="h-4 w-4" />
                </Button>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-zinc-400 hover:text-white hover:bg-zinc-800/40 rounded-md shrink-0"
                      disabled={busy||longBusy} title="Workspace & Project Settings"
                    >
                      <Settings className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent className="bg-zinc-900 border-zinc-800 text-zinc-200 w-52 text-xs">
                    <div className="px-2 py-1.5 text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">
                      Project Settings
                    </div>
                    {activeProjectId && (
                      <DropdownMenuItem
                        onClick={() => handleDeleteProject(activeProjectId)}
                        className="text-red-400 focus:text-red-400 focus:bg-red-950/20 cursor-pointer flex items-center gap-2"
                      >
                        <Trash className="h-3.5 w-3.5" />
                        Delete Active Project
                      </DropdownMenuItem>
                    )}
                    {!activeProjectId && (
                      <div className="px-2 py-1 text-[10px] text-zinc-500 italic">
                        Select a project to delete it
                      </div>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
  )

  const filteredAvailableClips = showStarredClipsOnly
    ? availableClips.filter(c => starredTakeIds.includes(c.id))
    : availableClips;

return (
    <div data-ready={isLoaded} className="flex flex-col gap-3 p-2 sm:p-4 lg:p-5 max-w-[1920px] mx-auto bg-background text-foreground min-h-[100dvh] @container min-w-0">
      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes soundwave {
          0%, 100% { height: 4px; }
          50% { height: 14px; }
        }
        .animate-soundwave-1 { animation: soundwave 0.6s ease-in-out infinite; }
        .animate-soundwave-2 { animation: soundwave 0.8s ease-in-out infinite; animation-delay: 0.15s; }
        .animate-soundwave-3 { animation: soundwave 0.7s ease-in-out infinite; animation-delay: 0.3s; }
      `}} />

      {/* Title block */}
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl tracking-tight font-semibold">ElevenLabs Workbench</h1>
          <p className="text-xs text-zinc-400">Local projects · Generation goes through this server to ElevenLabs.</p>
        </div>
        <div className="flex flex-wrap gap-2 min-w-0 items-center">
          {projectControl}
          <StoragePanel unsavedDraft={longDraft||draft.conflict||draft.unavailable||linesDraft.conflict||linesDraft.unavailable} activeProjectId={activeProjectId} busy={busy||longBusy} onChanged={refreshWorkspace}/>
        </div>
      </div>
      {([['Script',draft],['Dialogue',linesDraft]] as const).map(([label,state])=>state.conflict||state.unavailable?
        <div key={label} role="alert" className="flex flex-wrap gap-3 text-sm text-amber-400 items-center">
          {label} · {state.unavailable?'Could not save your draft. Copy it before closing this tab.':'This draft changed in another tab. Choose which version to keep.'}
          <Button size="sm" variant="outline" onClick={state.keep}>{state.unavailable?'Retry save':'Keep this tab'}</Button>
          {state.conflict&&<Button size="sm" variant="outline" onClick={state.load}>Load other draft</Button>}
        </div>:null)}
      <PendingRequests busy={busy||longBusy} onSaved={refreshWorkspace}/>

      {/* Navigation & Volume Row */}
      <div className="flex flex-col justify-between gap-1 min-w-0">
        {/* Tabs */}
        <div role="navigation" aria-label="Studio modes" className="grid grid-cols-2 sm:grid-cols-3 @5xl:flex items-center p-1 bg-zinc-950/80 border border-zinc-800 rounded-lg w-full gap-1 min-w-0">
          <Button
            variant={activeTab === 'expressive' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('expressive')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <Activity className="h-3.5 w-3.5 mr-1" />
            Expressive TTS
          </Button>
          <Button
            variant={activeTab === 'chunking' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('chunking')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <Layers className="h-3.5 w-3.5 mr-1" />
            Long form
          </Button>
          <Button
            variant={activeTab === 'dialogue' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('dialogue')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <MessageSquare className="h-3.5 w-3.5 mr-1" />
            Dialogue
          </Button>
          <Button
            variant={activeTab === 'voice2voice' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('voice2voice')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <Mic className="h-3.5 w-3.5 mr-1" />
            Voice changer
          </Button>
          <Button
            variant={activeTab === 'assembly' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('assembly')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <FileAudio className="h-3.5 w-3.5 mr-1" />
            Assembly
          </Button>
          <Button
            variant={activeTab === 'history' ? 'default' : 'ghost'}
            size="sm"
            disabled={isRecording || busy||longBusy}
            onClick={() => setActiveTab('history')}
            className="flex-1 rounded-md text-xs font-semibold shrink-0 h-9"
          >
            <History className="h-3.5 w-3.5 mr-1" />
            History ({displayedHistory.length})
          </Button>
        </div>

        {/* Combined Controls Toolbar (Volume, Zoom, Theme) */}
        <details className="text-xs text-zinc-400">
          <summary className="cursor-pointer py-2">Volume &amp; appearance</summary>        <div className="flex flex-wrap sm:flex-row items-center gap-2.5 w-full @6xl:w-auto">
          {/* Theme Mode & Color Switcher */}
          <div className="flex items-center gap-3 bg-zinc-950/80 border border-zinc-855 rounded-lg px-3 py-1.5 backdrop-blur-sm h-11 shrink-0 shadow-md">
            {/* Theme color circles */}
            <div className="flex items-center gap-1.5">
              {/* Zinc/Default */}
              <button
                onClick={() => applyThemeColor('zinc')}
                className={`h-4 w-4 rounded-full bg-zinc-500 border border-zinc-400/30 transition-all ${themeColor === 'zinc' ? 'ring-2 ring-purple-500 ring-offset-2 ring-offset-zinc-950 scale-110' : 'hover:scale-105 cursor-pointer'}`}
                title="Default Theme"
              />
              {/* Midnight Purple */}
              <button
                onClick={() => applyThemeColor('purple')}
                className={`h-4 w-4 rounded-full bg-purple-600 border border-purple-500/30 transition-all ${themeColor === 'purple' ? 'ring-2 ring-purple-500 ring-offset-2 ring-offset-zinc-950 scale-110' : 'hover:scale-105 cursor-pointer'}`}
                title="Midnight Purple"
              />
              {/* Forest Sage */}
              <button
                onClick={() => applyThemeColor('green')}
                className={`h-4 w-4 rounded-full bg-emerald-600 border border-emerald-500/30 transition-all ${themeColor === 'green' ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-zinc-950 scale-110' : 'hover:scale-105 cursor-pointer'}`}
                title="Forest Sage"
              />
              {/* Nordic Blue */}
              <button
                onClick={() => applyThemeColor('blue')}
                className={`h-4 w-4 rounded-full bg-cyan-600 border border-cyan-500/30 transition-all ${themeColor === 'blue' ? 'ring-2 ring-cyan-500 ring-offset-2 ring-offset-zinc-950 scale-110' : 'hover:scale-105 cursor-pointer'}`}
                title="Nordic Blue"
              />
              {/* Amber Gold */}
              <button
                onClick={() => applyThemeColor('amber')}
                className={`h-4 w-4 rounded-full bg-amber-500 border border-amber-400/30 transition-all ${themeColor === 'amber' ? 'ring-2 ring-amber-500 ring-offset-2 ring-offset-zinc-950 scale-110' : 'hover:scale-105 cursor-pointer'}`}
                title="Amber Gold"
              />
            </div>

            <div className="w-px h-5 bg-zinc-800 shrink-0" />

            {/* Mode Toggle Button */}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleThemeMode}
              className="h-7 w-7 text-zinc-400 hover:text-white rounded-md p-0 hover:bg-zinc-800/40"
              title={themeMode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            >
              {themeMode === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-purple-400" />}
            </Button>
          </div>

          {/* Global Zoom Scaler */}
          <div className="flex items-center gap-1.5 bg-zinc-950/80 border border-zinc-855 rounded-lg px-3 py-1.5 backdrop-blur-sm text-xs shrink-0 shadow-md h-11 select-none">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => handleZoomChange(zoomLevel - 10)}
              className="h-7 w-7 text-zinc-400 hover:text-white shrink-0 p-0 hover:bg-zinc-800/40 rounded-md font-bold text-sm"
              title="Zoom Out"
              disabled={zoomLevel <= 80}
            >
              -
            </Button>
            <span
              onClick={() => handleZoomChange(100)}
              className="text-xs font-semibold text-zinc-300 font-mono w-10 text-center cursor-pointer hover:text-purple-400 transition-colors"
              title="Reset Zoom to 100%"
            >
              {zoomLevel}%
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => handleZoomChange(zoomLevel + 10)}
              className="h-7 w-7 text-zinc-400 hover:text-white shrink-0 p-0 hover:bg-zinc-800/40 rounded-md font-bold text-sm"
              title="Zoom In"
              disabled={zoomLevel >= 130}
            >
              +
            </Button>
          </div>

          {/* Global Volume Slider */}
          <div className="flex items-center gap-2.5 bg-zinc-950/80 border border-zinc-855 rounded-lg px-3.5 py-1.5 backdrop-blur-sm text-xs w-full sm:w-60 shrink-0 shadow-md h-11">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                if (globalVolume > 0) {
                  setPreviousVolume(globalVolume);
                  setGlobalVolume(0);
                } else {
                  setGlobalVolume(previousVolume > 0 ? previousVolume : 0.8);
                }
              }}
              className="h-7 w-7 text-zinc-400 hover:text-white shrink-0 p-0 hover:bg-zinc-800/40 rounded-md"
              title={globalVolume > 0 ? "Mute All" : "Unmute"}
            >
              {globalVolume > 0 ? <Volume2 className="h-4 w-4 text-purple-400" /> : <VolumeX className="h-4 w-4 text-zinc-500" />}
            </Button>
            <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider shrink-0">Vol</span>
            <Slider
              aria-label="Volume" value={[globalVolume * 100]}
              onValueChange={(val) => setGlobalVolume(val[0] / 100)}
              max={100}
              min={0}
              step={1}
              className="flex-1 [&>.relative>.bg-primary]:bg-purple-500"
            />
            <span className="text-xs font-mono text-zinc-300 w-10 text-right shrink-0">{Math.round(globalVolume * 100)}%</span>
          </div>
        </div>
        </details>
      </div>


<div className="grid grid-cols-1 @4xl:grid-cols-12 gap-6 min-w-0">

        {/* LEFT COLUMN - Settings controls (Shown for TTS & Chunking & Dialogue) */}
        {activeTab !== 'history' && activeTab !== 'assembly' && (
          <div className="@4xl:col-span-4 order-last @4xl:order-first space-y-3 min-w-0">


            {/* Model & Voice Selectors */}
            <Card className="border-zinc-800 bg-zinc-950/40 backdrop-blur-sm">
              <CardHeader className="p-5 pb-3 flex flex-row items-center justify-between">
                <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                  <Settings className="h-4 w-4 text-purple-400" />
                  Model and voice
                </CardTitle>
              </CardHeader>
              <CardContent className="px-5 pb-5 pt-0 space-y-4">
                {/* Model */}
                <div className="space-y-2">
                  <Label htmlFor="model-select" className="text-sm font-semibold text-zinc-300">Model</Label>
                  <Select value={selectedModelId} onValueChange={handleModelChange}>
                    <SelectTrigger id="model-select" className="bg-zinc-900 border-zinc-850 text-sm h-10 flex-1 min-w-0">
                      <SelectValue placeholder="Select model" />
                    </SelectTrigger>
                    <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                      {modelsLoading ? (
                        <SelectItem value="loading" disabled>Loading models...</SelectItem>
                      ) : (
                        filteredModels.map(m => (
                          <SelectItem key={m.model_id} value={m.model_id} className="text-sm">
                            {m.name}
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  {missingModel && <p role="alert" className="text-xs text-amber-400">Choose a compatible model. {selectedModelId} is unavailable.</p>}
                  {!zenMode && cap.tts && <p className="text-xs text-zinc-400">
                    {isDialogue?'Up to '+cap.maxDialogueCharacters+' characters across 10 voices.':(limit?limit.toLocaleString()+' characters · '+(cap.limitSource==='provider'?'account limit':'documented limit'):'Limit unknown')}
                    {cap.stitching?' · Request stitching':' · No request stitching'}
                  </p>}

                </div>

                {/* Voice Search & Grid */}
                <div className="space-y-2">
                  <Label className="text-sm font-semibold text-zinc-300">Voice Selector</Label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-3 h-4 w-4 text-zinc-500" />
                      <Input
                        placeholder="Search voice name, gender, accent..."
                        className="pl-9 bg-zinc-900 border-zinc-850 text-sm h-10 focus-visible:ring-purple-800"
                        value={voiceSearch}
                        onChange={(e) => setVoiceSearch(e.target.value)}
                      />
                    </div>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => setShowFavoritesOnly(!showFavoritesOnly)}
                      className={`h-10 w-10 border-zinc-850 shrink-0 ${showFavoritesOnly ? 'bg-purple-950/40 text-purple-400 border-purple-800/40 hover:bg-purple-950/50 hover:text-purple-300' : 'bg-zinc-900 text-zinc-400 hover:text-white'}`}
                      title={showFavoritesOnly ? "Showing favorites only" : "Filter by favorites"}
                    >
                      <Star className={`h-4 w-4 ${showFavoritesOnly ? 'fill-purple-400 text-purple-400' : ''}`} />
                    </Button>
                  </div>

                  <ScrollArea className="h-52 border border-zinc-850 rounded-lg bg-zinc-900/40 p-2.5">
                    {voicesLoading ? (
                      <div className="space-y-2 p-1">
                        <Skeleton className="h-8 w-full bg-zinc-900/60" />
                        <Skeleton className="h-8 w-full bg-zinc-900/60" />
                        <Skeleton className="h-8 w-full bg-zinc-900/60" />
                        <Skeleton className="h-8 w-full bg-zinc-900/60" />
                      </div>
                    ) : filteredVoices.length === 0 ? (
                      <div className="text-xs text-zinc-500 p-4 text-center flex flex-col items-center justify-center gap-3">
                        {/^[a-zA-Z0-9_-]{15,35}$/.test(voiceSearch.trim()) ? (
                          <div className="w-full space-y-2">
                            <span className="text-[11px] block text-zinc-400">This looks like a Custom Voice ID.</span>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={async () => {
                                const targetId = voiceSearch.trim();
                                handleVoiceSelect(targetId);
                                toast.info(`Attempting to fetch voice metadata...`);

                                let newVoice: CustomVoice;
                                try {
                                  const res = await getVoice(targetId);
                                  if (res.ok) {
                                    newVoice = {
                                      ...res.value,
                                      isCustom: true,
                                      previewUrl: res.value.previewUrl || ((res.value as unknown as Record<string, unknown>).preview_url as string)
                                    } as CustomVoice;
                                    toast.success(`Custom voice "${newVoice.name}" loaded and saved successfully!`);
                                  } else {
                                    toast.warning(`Custom ID selected. (Metadata lookup failed: ${res.error})`);
                                    const friendlyName = prompt(
                                      `We couldn't fetch metadata for Voice ID "${targetId}" from ElevenLabs (it might be a public/shared voice).\n\nPlease enter a name for this voice to save it:`,
                                      `Custom Voice (${targetId.substring(0, 5)})`
                                    ) || `Custom (${targetId.substring(0, 8)})`;

                                    const customPreviewUrl = prompt(
                                      `Optional: Enter an audio preview URL (MP3/WAV link) for "${friendlyName}":`,
                                      ""
                                    ) || undefined;

                                    newVoice = {
                                      voiceId: targetId,
                                      name: friendlyName,
                                      previewUrl: customPreviewUrl,
                                      labels: { gender: 'custom', accent: 'id' },
                                      isCustom: true
                                    };
                                  }
                                } catch (e) {
                                  console.error(e);
                                  toast.warning(`Custom ID selected (offline fallback).`);

                                  const friendlyName = prompt(
                                    `Offline fallback for Voice ID "${targetId}".\n\nPlease enter a name for this voice:`,
                                    `Custom Voice (${targetId.substring(0, 5)})`
                                  ) || `Custom (${targetId.substring(0, 8)})`;

                                  const customPreviewUrl = prompt(
                                    `Optional: Enter an audio preview URL (MP3/WAV link) for "${friendlyName}":`,
                                    ""
                                  ) || undefined;

                                  newVoice = {
                                    voiceId: targetId,
                                    name: friendlyName,
                                    previewUrl: customPreviewUrl,
                                    labels: { gender: 'custom', accent: 'id' },
                                    isCustom: true
                                  };
                                }

                                // Update state
                                setVoices(prev => {
                                  if (!prev.some(v => v.voiceId === newVoice.voiceId)) {
                                    return [newVoice, ...prev];
                                  }
                                  return prev;
                                });

                                // Save to IndexedDB
                                try {
                                  await saveCustomVoiceLocal(newVoice);
                                } catch (e) {
                                  console.error('Failed to save custom voice to IndexedDB:', e);
                                }
                              }}
                              className="w-full border-purple-800/40 text-purple-400 hover:text-purple-300 hover:bg-purple-950/20 text-[11px] font-semibold h-8"
                            >
                              Add & Use Custom Voice ID
                            </Button>
                          </div>
                        ) : (
                          <>
                            <span>No matching voices found.</span>
                            {showFavoritesOnly && (
                              <Button
                                variant="link"
                                size="sm"
                                onClick={() => setShowFavoritesOnly(false)}
                                className="text-purple-400 hover:text-purple-300 text-[11px] p-0 h-auto"
                              >
                                Disable Favorites Filter
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-1.5">
                        {displayedVoices.map(v => {
                          const isSelected = selectedVoiceId === v.voiceId;
                          const isFav = favoriteVoices.includes(v.voiceId);
                          return (
                            <div
                              key={v.voiceId}
                              className={`flex items-center justify-between p-2 px-2.5 rounded-md transition-all text-xs border ${
                                isSelected
                                  ? 'bg-purple-950/20 text-purple-200 font-medium border-purple-800/45 shadow-sm shadow-purple-950/50'
                                  : v.isCustom
                                    ? 'bg-purple-950/5 border-purple-900/20 hover:bg-purple-950/10 text-zinc-300'
                                    : 'hover:bg-zinc-900/60 text-zinc-300 border-transparent'
                              }`}
                            >
                              <div
                                className="flex-1 cursor-pointer flex items-center gap-1.5 min-w-0"
                                onClick={() => handleVoiceSelect(v.voiceId)}
                              >
                                <span className="truncate text-[13px] font-medium text-zinc-200">{v.name}</span>
                                {v.isCustom && (
                                  <span className="text-[9px] font-bold px-1 py-0.5 bg-purple-900/40 text-purple-300 border border-purple-800/30 rounded shrink-0">
                                    Custom
                                  </span>
                                )}
                                {v.labels?.gender && (
                                  <span className="text-[10px] px-1.5 py-0.5 bg-zinc-800 text-zinc-400 rounded border border-zinc-700 capitalize shrink-0">
                                    {v.labels.gender}
                                  </span>
                                )}
                                {v.labels?.accent && (
                                  <span className="text-[10px] px-1.5 py-0.5 bg-zinc-800/40 text-zinc-500 rounded truncate max-w-[80px] shrink-0">
                                    {v.labels.accent}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-zinc-400 hover:text-white hover:bg-zinc-800/50 rounded-md shrink-0"
                                  onClick={(e) => { e.stopPropagation(); handleVoicePreview(v.previewUrl || ((v as unknown as Record<string, unknown>).preview_url as string), v.voiceId); }}
                                >
                                  {previewingVoiceId === v.voiceId ? (
                                    <div className="flex items-end gap-[2px] h-3.5 w-3.5 shrink-0 justify-center mb-[1px]">
                                      <span className="w-[2px] bg-purple-400 rounded-full animate-soundwave-1" />
                                      <span className="w-[2px] bg-purple-400 rounded-full animate-soundwave-2" />
                                      <span className="w-[2px] bg-purple-400 rounded-full animate-soundwave-3" />
                                    </div>
                                  ) : (
                                    <Volume2 className="h-4 w-4" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8 text-zinc-500 hover:text-yellow-400 hover:bg-zinc-800/50 rounded-md shrink-0"
                                  onClick={(e) => { e.stopPropagation(); toggleFavorite(v.voiceId); }}
                                >
                                  <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-yellow-400 text-yellow-400' : ''}`} />
                                </Button>
                                {v.isCustom && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-zinc-500 hover:text-red-400 hover:bg-zinc-800/50 rounded-md shrink-0"
                                    onClick={(e) => deleteCustomVoice(v.voiceId, e)}
                                    title="Delete custom voice"
                                  >
                                    <Trash className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </div>
                          );
                        })}

                        {filteredVoices.length > voiceListLimit && (
                          <div className="pt-2 pb-1 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setVoiceListLimit(prev => prev + 100)}
                              className="text-xs text-purple-400 hover:text-purple-300 hover:bg-purple-950/20 w-full font-medium h-8"
                            >
                              Load More Voices ({filteredVoices.length - voiceListLimit} remaining)
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </ScrollArea>

                  {/* Bulk Voice Management Form */}
                  {isImportOpen && (
                    <div className="space-y-2.5 p-3 bg-zinc-900/60 border border-zinc-800/80 rounded-lg mt-2">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] font-bold text-purple-400 tracking-wider uppercase">Bulk Import Voice IDs</span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-5 w-5 text-zinc-500 hover:text-white"
                          onClick={() => setIsImportOpen(false)}
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      <Textarea
                        placeholder="Paste Voice IDs (one per line, or comma-separated)..."
                        value={bulkImportText}
                        onChange={(e) => setBulkImportText(e.target.value)}
                        className="bg-zinc-950 border-zinc-850 text-xs min-h-[90px] text-zinc-300 placeholder:text-zinc-700 leading-relaxed font-mono focus-visible:ring-purple-800"
                      />
                      <Button
                        size="sm"
                        onClick={executeBulkImport}
                        className="w-full bg-purple-600 hover:bg-purple-700 text-xs font-semibold h-8"
                      >
                        Import {bulkImportText.split(/[\n,\s;]+/).map(s => s.trim()).filter(Boolean).length} voices
                      </Button>
                    </div>
                  )}

                  {/* Bulk Voice Management Actions Row */}
                  <div className="pt-3 border-t border-zinc-900/80 flex flex-col gap-2.5 mt-2.5">
                    <div className="flex items-center justify-between text-xs text-zinc-400 font-semibold uppercase tracking-wider text-[11px]">
                      <span>MANAGE SAVED VOICES</span>
                      <span className="font-bold text-purple-400">
                        Custom: {voices.filter(v => v.isCustom).length}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setIsImportOpen(!isImportOpen)}
                        className={`text-xs h-8 px-3 border-zinc-800 hover:text-purple-300 font-semibold ${isImportOpen ? 'bg-purple-950/20 text-purple-400 border-purple-800/30' : 'bg-zinc-900 text-zinc-400'}`}
                        title="Bulk import Voice IDs (CSV/Lines)"
                      >
                        <Plus className="h-3.5 w-3.5 mr-1 shrink-0" /> Import
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleExportVoices}
                        className="text-xs h-8 px-3 bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-purple-300 font-semibold"
                        title="Export custom voices to JSON file"
                      >
                        <Download className="h-3.5 w-3.5 mr-1 shrink-0" /> Export
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={handleClearCustomVoices}
                        className="text-xs h-8 px-3 bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-red-400 hover:border-red-900/30 font-semibold"
                        title="Wipe all custom voices from browser database"
                      >
                        <Trash className="h-3.5 w-3.5 mr-1 shrink-0" /> Clear All
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Voice Settings Sliders */}
            <Card className="border-zinc-800 bg-zinc-950/40 backdrop-blur-sm">
              <CardHeader className="p-5 pb-3 flex flex-col space-y-2">
                <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                  <Sliders className="h-4 w-4 text-purple-400" />
                  Voice Settings
                </CardTitle>
                <div className="grid grid-cols-3 gap-1 bg-zinc-900/60 p-1 rounded-md border border-zinc-850 w-full mt-1.5 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => applyPreset('creative')}
                    className="text-[11px] h-7 bg-transparent hover:bg-zinc-850 text-zinc-300 hover:text-white px-2 py-0"
                  >
                    Creative
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => applyPreset('balanced')}
                    className="text-[11px] h-7 bg-transparent hover:bg-zinc-850 text-zinc-300 hover:text-white px-2 py-0"
                  >
                    Balanced
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => applyPreset('robust')}
                    className="text-[11px] h-7 bg-transparent hover:bg-zinc-850 text-zinc-300 hover:text-white px-2 py-0"
                  >
                    Robust
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="px-5 pb-5 pt-0 space-y-4">
                <TooltipProvider delayDuration={300}>
                  {/* Stability */}
                  <div className="space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-zinc-300 font-semibold text-[13px]">Stability</span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="h-3.5 w-3.5 text-zinc-500 hover:text-zinc-300 cursor-help transition-colors" />
                          </TooltipTrigger>
                          <TooltipContent className="bg-zinc-900 border border-zinc-800 text-zinc-300 max-w-[280px] p-3 shadow-xl">
                            <p className="font-semibold text-zinc-100 mb-1">Stability</p>
                            <p>Lower values vary the delivery. Higher values make the next take more predictable.</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                      <span className="font-mono text-xs text-purple-400 bg-purple-950/20 px-1.5 py-0.5 rounded border border-purple-900/30">
                        {Math.round(effectiveStability * 100)}%
                      </span>
                    </div>
                    <Slider
                      aria-label="Stability" value={[effectiveStability]}
                      onValueChange={(val) => setStability(val[0])}
                      max={1}
                      min={0}
                      step={cap.stabilityStep}
                      className="[&>.relative>.bg-primary]:bg-purple-500 mt-1"
                    />
                    {!zenMode && (
                      <div className="flex justify-between text-xs text-zinc-500">
                        <span>Variable / Expressive</span>
                        <span>Stable Narration</span>
                      </div>
                    )}
                  </div>

                  {/* Similarity Boost */}
                  {(isDialogue?cap.dialogueSimilarity:cap.similarity) && <div className="space-y-2">
                    <div className="flex justify-between items-center text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="text-zinc-300 font-semibold text-[13px]">Clarity / Similarity</span>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className="h-3.5 w-3.5 text-zinc-500 hover:text-zinc-300 cursor-help transition-colors" />
                          </TooltipTrigger>
                          <TooltipContent className="bg-zinc-900 border border-zinc-800 text-zinc-300 max-w-[280px] p-3 shadow-xl">
                            <p className="font-semibold text-zinc-100 mb-1">Similarity Boost</p>
                            <p>Higher similarity matches the source voice more closely and may reproduce recording noise.</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                      <span className="font-mono text-xs text-purple-400 bg-purple-950/20 px-1.5 py-0.5 rounded border border-purple-900/30">
                        {Math.round(similarityBoost * 100)}%
                      </span>
                    </div>
                    <Slider
                      aria-label="Similarity" value={[similarityBoost]}
                      onValueChange={(val) => setSimilarityBoost(val[0])}
                      max={1}
                      min={0}
                      step={0.01}
                      className="[&>.relative>.bg-primary]:bg-purple-500 mt-1"
                    />
                    {!zenMode && (
                      <div className="flex justify-between text-xs text-zinc-500">
                        <span>Natural Variance</span>
                        <span>High Similarity</span>
                      </div>
                    )}
                  </div>}

                  {/* Style Exaggeration */}
                  {cap.style && !isDialogue && (
                    <div className="space-y-2">
                      <div className="flex justify-between items-center text-xs">
                        <div className="flex items-center gap-1.5">
                          <span className="text-zinc-300 font-semibold text-[13px]">Style Exaggeration</span>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Info className="h-3.5 w-3.5 text-zinc-500 hover:text-zinc-300 cursor-help transition-colors" />
                            </TooltipTrigger>
                            <TooltipContent className="bg-zinc-900 border border-zinc-800 text-zinc-300 max-w-[280px] p-3 shadow-xl">
                              <p className="font-semibold text-zinc-100 mb-1">Style Exaggeration</p>
                              <p>Adds emphasis. Start at zero and listen for artifacts before increasing it.</p>
                            </TooltipContent>
                          </Tooltip>
                        </div>
                        <span className="font-mono text-xs text-purple-400 bg-purple-950/20 px-1.5 py-0.5 rounded border border-purple-900/30">
                          {Math.round(style * 100)}%
                        </span>
                      </div>
                      <Slider
                        value={[style]}
                        onValueChange={(val) => setStyle(val[0])}
                        max={1}
                        min={0}
                        step={0.01}
                        className="[&>.relative>.bg-primary]:bg-purple-500 mt-1"
                      />
                      {!zenMode && (
                        <div className="flex justify-between text-xs text-zinc-500">
                          <span>More Neutral</span>
                          <span>Stronger Accent/Intonation</span>
                        </div>
                      )}
                    </div>
                  )}
                </TooltipProvider>

                {/* Speed */}
                {cap.speed && !isDialogue && <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-zinc-300 font-semibold text-[13px]">Speed</span>
                    <span className="font-mono text-xs text-purple-400 bg-purple-950/20 px-1.5 py-0.5 rounded border border-purple-900/30">
                      {speed.toFixed(1)}x
                    </span>
                  </div>
                  <Slider
                    aria-label="Speed"
                    value={[speed]}
                    onValueChange={(val) => setSpeed(val[0])}
                    max={1.2}
                    min={0.7}
                    step={0.05}
                    className="[&>.relative>.bg-primary]:bg-purple-500 mt-1"
                  />
                </div>}

                {/* Speaker Boost Toggle */}
                {cap.speakerBoost && !isDialogue && <div className="flex items-center justify-between border-t border-zinc-900 pt-3.5 mt-2">
                  <div className="flex flex-col">
                    <span className="text-xs font-semibold text-zinc-300">Speaker Boost</span>
                    {!zenMode && <span className="text-xs text-zinc-500">Boost original clone similarity</span>}
                  </div>
                  <Switch
                    aria-label="Speaker boost" checked={useSpeakerBoost}

                    onCheckedChange={setUseSpeakerBoost}
                  />
                </div>}
              </CardContent>
            </Card>

            <details className="rounded-lg border border-zinc-800 p-3">
              <summary className="cursor-pointer font-medium text-sm">{isSts?'Output format':'Advanced · Seed, language & output'}</summary>
            <Card className="border-zinc-800 bg-zinc-950/40 backdrop-blur-sm">
              <CardContent className="p-5 space-y-4">
                {/* Seed */}                {!isSts&&<>
                <div className="space-y-2">
                  <Label htmlFor="seed-input" className="text-sm font-semibold text-zinc-300 flex flex-wrap items-center justify-between gap-1.5">
                    <span>Sampling Seed</span>
                    <span className="text-xs text-zinc-500 font-normal shrink-0">Empty for random</span>
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="seed-input"
                      placeholder="e.g. 133742 (0..4294967295)"
                      value={seed}
                      onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ''))}
                      className="bg-zinc-900 border-zinc-855 text-sm h-10 flex-1"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={isSeedLocked?"Unlock seed":"Lock seed"} onClick={() => setIsSeedLocked(!isSeedLocked)}
                      className={`h-10 w-10 border-zinc-850 shrink-0 ${isSeedLocked ? 'bg-zinc-800 text-zinc-100 border-zinc-700' : 'bg-zinc-900 text-zinc-400'}`}
                      title={isSeedLocked ? 'Seed locked' : 'Seed unlocked'}
                    >
                      {isSeedLocked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>                </>}
                {cap.languageCode&&<label className="block text-xs">Language override
                  <Input list="language-codes" placeholder="Auto (or en, uk, ro…)" maxLength={3} value={language} onChange={e=>setLanguage(e.target.value.toLowerCase())}/>
                  <datalist id="language-codes">{cap.languages.map(l=><option key={l.language_id} value={l.language_id}>{l.name}</option>)}</datalist></label>}
                {cap.cloneStrength&&<label className="block text-xs">Clone strength · fine-tuned professional clones only
                  <Input type="number" placeholder="Provider default" min={0} max={1} step={.05} value={clone} onChange={e=>setClone(e.target.value)}/></label>}
                {cap.dictionaries&&<details className="text-xs"><summary className="cursor-pointer">Pronunciation dictionary</summary>
                  <Input aria-label="Pronunciation dictionary ID" value={dictionary} onChange={e=>setDictionary(e.target.value)} placeholder="Dictionary ID"/>
                  <Input aria-label="Dictionary version ID" value={dictionaryVersion} onChange={e=>setDictionaryVersion(e.target.value)} placeholder="Version ID"/>
                </details>}

                {/* Format selection */}
                <div className="space-y-3.5 pt-1">
                  <div className="space-y-2">
                    <Label htmlFor="format-select" className="text-sm font-semibold text-zinc-300">Output Quality</Label>
                    <Select value={outputFormat} onValueChange={setOutputFormat}>
                      <SelectTrigger id="format-select" className="bg-zinc-900 border-zinc-855 text-sm h-10 w-full min-w-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                        {cap.outputFormats.map(f => (
                          <SelectItem key={f} value={f}>{OUTPUT_FORMATS.find(opt=>opt.value===f)?.label||f}</SelectItem>
                        ))}


                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="norm-select" className="text-sm font-semibold text-zinc-300">Text Normalization</Label>
                    <Select value={applyTextNormalization} onValueChange={(val: string) => setApplyTextNormalization(val as 'auto' | 'on' | 'off')}>
                      <SelectTrigger id="norm-select" className="bg-zinc-900 border-zinc-855 text-sm h-10 w-full min-w-0">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                        <SelectItem value="auto" className="text-sm">Auto Normalization</SelectItem>
                        <SelectItem value="on" className="text-sm">Force Normalization</SelectItem>
                        <SelectItem value="off" className="text-sm">No Normalization</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* Timestamps switch */}                {cap.tts&&<div className="space-y-2 border-t pt-3">
                  <label className="flex items-center justify-between gap-3 text-xs">Enterprise zero retention
                    <Switch checked={zeroRetention} onCheckedChange={value=>{
                      setZeroRetention(value)
                      safeSetLocalStorage('tts-workbench-zero-retention',String(value))
                    }} aria-label="Enterprise zero retention"/>
                  </label>
                  <p className="text-xs text-zinc-400">{zeroRetention?'Provider history and request stitching disabled. Requires an eligible account.':'ElevenLabs may retain submitted text and audio under your account settings.'}</p>
                </div>}
                {cap.alignment && <>
                <div className="flex items-center justify-between border-t border-zinc-900 pt-3.5 text-xs mt-2">
                  <div className="flex flex-col">
                    <span className="text-xs font-semibold text-zinc-300">Generate Character Alignment</span>
                    <span className="text-xs text-zinc-500">Return timing JSON for subtitle export</span>
                  </div>
                  <Switch
                    aria-label="Generate character alignment" checked={withTimestamps}
                    onCheckedChange={setWithTimestamps}
                  />
                </div></>}
              </CardContent>
            </Card>            </details>

            {/* API Usage & Economy Widget */}
            <Card className="border-zinc-800 bg-zinc-950/40 backdrop-blur-sm">
              <CardHeader className="py-3 px-4 border-b border-zinc-900/60 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  API Usage & Economy
                </CardTitle>
                {subInfo && (
                  <span className="text-[10px] bg-purple-900/40 text-purple-300 font-semibold px-2 py-0.5 rounded capitalize">
                    {subInfo.tier} Plan
                  </span>
                )}
              </CardHeader>
              <CardContent className="p-4 space-y-3.5">
                {subInfo ? (
                  <div className="space-y-2">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-zinc-500 font-medium">ElevenLabs Remaining:</span>
                      <span className="text-zinc-300 font-bold font-mono">
                        {Math.max(0, subInfo.characterLimit - subInfo.characterCount).toLocaleString()} / {subInfo.characterLimit.toLocaleString()} chars
                      </span>
                    </div>
                    <div className="w-full bg-zinc-900 rounded-full h-1.5 overflow-hidden">
                      <div
                        className="bg-purple-500 h-1.5 rounded-full transition-all duration-300"
                        style={{ width: `${Math.max(0, Math.min(100, ((subInfo.characterLimit - subInfo.characterCount) / subInfo.characterLimit) * 100))}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[9px] text-zinc-500">
                      <span>Used: {subInfo.characterCount.toLocaleString()} chars</span>
                      <span>Resets: {subInfo.resetDate}</span>
                    </div>
                  </div>
                ) : (
                  <div className="text-[10px] text-zinc-500 flex items-center gap-1.5 p-2 bg-zinc-900/30 rounded border border-zinc-900">
                    <AlertTriangle className="h-3.5 w-3.5 text-zinc-600 shrink-0" />
                    <span>ElevenLabs Subscription details unavailable (No API key or offline).</span>
                  </div>
                )}
                <div className="border-t border-zinc-900 pt-3">
                  <div className="text-[10px] text-zinc-500 font-mono flex items-center justify-between mb-2">
                    <span>CURRENT WORKBENCH SESSION</span>
                    <span className="w-2 h-2 bg-green-500 rounded-full animate-ping" />
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">Session Cost</div>
                      <div className="text-xs font-bold font-mono text-zinc-300 mt-0.5">
                        {sessionStats.charactersUsed.toLocaleString()} chars
                      </div>
                    </div>
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">Generations</div>
                      <div className="text-xs font-bold font-mono text-zinc-300 mt-0.5">
                        {sessionStats.generationsCount} runs
                      </div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Zen Mode Toggle */}
            <div className="flex items-center justify-between bg-zinc-950/40 border border-zinc-800 rounded-lg px-4 py-2.5 backdrop-blur-sm text-xs">
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold text-zinc-300">Zen Focus Mode</span>
                <span className="text-[10px] text-zinc-500">Hide dashboard guides and footnotes</span>
              </div>
              <Switch
                checked={zenMode}
                onCheckedChange={toggleZenMode}
              />
            </div>

          </div>
        )}

        {/* RIGHT COLUMN - Tab Contents */}
          <div className="@4xl:col-span-8 space-y-4 min-w-0" hidden={activeTab==='history'||activeTab==='assembly'}>
            {isApiKeyMissing && <p className="text-sm text-zinc-400">Write and edit locally. Use <strong>Set API Key</strong> to generate speech.</p>}
            {activeTab!=='history'&&activeTab!=='assembly'&&<div className="flex items-center flex-wrap gap-2 text-xs">
              <button className="@4xl:hidden border border-zinc-700 rounded-md px-3 py-2 max-w-full truncate hover:border-purple-400"
                onClick={()=>{document.getElementById('model-select')?.scrollIntoView({block:'center'});document.getElementById('model-select')?.focus()}}>
                {model?.name||selectedModelId} · {voice?.name||'Choose voice'} · Settings
              </button>
              {rateLimitSeconds>0 && <span role="status">Wait {rateLimitSeconds}s before submitting again.</span>}
            </div>}
            {configIssue&&activeTab!=='expressive'&&activeTab!=='dialogue'&&<p role="alert" className="text-xs text-amber-400">{configIssue}</p>}


            {/* Tab: Expressive TTS */}
            {activeTab === 'expressive' && (
              <Card className="border-zinc-800 bg-zinc-950/20 py-4 gap-3">
                <CardHeader className="px-4">
                  <CardTitle className="text-sm font-semibold flex flex-wrap gap-1 justify-between items-center">
                    <span>Source Script</span>
                    {!zenMode && (
                      <span className="text-xs text-zinc-400 font-normal">{cap.tags?"Audio tags supported":"Plain text"}</span>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="px-4 space-y-3">
                  <div className="relative">
                    <Textarea
                      aria-label="Source script" ref={textareaRef}
                      placeholder="Write or paste your script…"
                      className="bg-zinc-900 border-zinc-850 text-sm min-h-[160px] md:min-h-[220px] max-h-[500px] resize-y text-zinc-100 leading-relaxed focus-visible:ring-purple-800 p-3.5"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                    />
                    <div className={`absolute right-3.5 bottom-3.5 text-xs font-mono bg-zinc-950/60 px-1.5 py-0.5 rounded border border-zinc-800/35 transition-colors ${limit && charCount > limit ? 'text-red-400 border-red-900/50' : 'text-zinc-500'}`}>
                      {charCount.toLocaleString()} / {limit?.toLocaleString()||'unknown'}
                    </div>
                  </div>

                  {/* Emotion tag quick links */}
                  {cap.tags&&<div className="space-y-2 border-t border-zinc-900/60 pt-3.5">
                    <div className="flex justify-between items-center">
                      <button
                        onClick={() => setShowTags(!showTags)}
                        className="flex justify-between items-center text-[11px] font-bold uppercase tracking-wider text-zinc-400 hover:text-zinc-200 transition-colors flex-1"
                      >
                        <span className="flex items-center gap-1.5">
                          <Smile className="h-4 w-4 text-purple-400" />
                          Insert Emotional Steering Tag
                        </span>
                        <ChevronDown className={`h-4 w-4 text-zinc-500 transition-transform duration-200 ${showTags ? 'rotate-180' : ''}`} />
                      </button>
                      {showTags && !isAddingTag && (
                        <button
                          onClick={() => setIsAddingTag(true)}
                          className="text-purple-400 hover:text-purple-300 font-bold lowercase text-xs flex items-center gap-0.5 ml-3 shrink-0"
                        >
                          + Custom Tag
                        </button>
                      )}
                    </div>

                    {showTags && isAddingTag && (
                      <div className="p-3.5 bg-zinc-900/40 border border-zinc-850 rounded-lg space-y-2.5 mt-2 animate-in fade-in slide-in-from-top-1 duration-200">
                        <div className="text-xs font-bold text-zinc-350 flex items-center gap-1.5">
                          <Plus className="h-3.5 w-3.5 text-purple-450" /> Add Custom Steering Tag
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label htmlFor="tag-label-input" className="text-[10px] uppercase font-bold text-zinc-550">Label (e.g. 🎭 Dramatic)</Label>
                            <Input
                              id="tag-label-input"
                              placeholder="e.g. 🎭 Dramatic"
                              value={newTagLabel}
                              onChange={(e) => setNewTagLabel(e.target.value)}
                              className="h-8 bg-zinc-950 border-zinc-800 text-xs text-zinc-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="tag-prompt-input" className="text-[10px] uppercase font-bold text-zinc-550">Steering Prompt (e.g. [dramatic])</Label>
                            <Input
                              id="tag-prompt-input"
                              placeholder="e.g. dramatic"
                              value={newTagPrompt}
                              onChange={(e) => setNewTagPrompt(e.target.value)}
                              className="h-8 bg-zinc-950 border-zinc-800 text-xs text-zinc-200"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2 pt-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setIsAddingTag(false);
                              setNewTagLabel('');
                              setNewTagPrompt('');
                            }}
                            className="h-7 text-xs text-zinc-400 hover:text-white"
                          >
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            onClick={saveCustomTag}
                            className="h-7 text-xs bg-purple-600 hover:bg-purple-700 text-white font-bold px-3"
                          >
                            Save Tag
                          </Button>
                        </div>
                      </div>
                    )}

                    {showTags && (
                      <div className="flex flex-wrap gap-1.5 pt-1.5 animate-in fade-in slide-in-from-top-1 duration-200">
                        {EMOTION_TAGS.map(t => (
                          <Button
                            key={t.tag}
                            variant="outline"
                            size="sm"
                            onClick={() => insertTag(t.tag)}
                            className="text-[11px] h-7 px-3 rounded-full bg-zinc-900 border-zinc-800 hover:border-purple-600/40 hover:bg-purple-950/10 hover:text-purple-300 transition-all duration-200 font-medium"
                          >
                            {t.label}
                          </Button>
                        ))}

                        {customTags.map(t => (
                          <div
                            key={t.tag}
                            onClick={() => insertTag(t.tag)}
                            className="group flex items-center gap-1.5 text-[11px] h-7 px-3 rounded-full bg-purple-950/10 border border-purple-900/40 text-purple-300 hover:bg-purple-900/20 hover:text-white cursor-pointer select-none transition-all duration-200 font-medium"
                          >
                            <span>{t.label}</span>
                            <span
                              onClick={(e) => deleteCustomTag(t.tag, e)}
                              className="text-purple-500 hover:text-red-400 opacity-0 group-hover:opacity-100 font-bold ml-1.5 text-[10px] transition-opacity duration-150"
                              title="Delete tag"
                            >
                              ✕
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>}

                  {/* Snippets Library */}
                  <div className="space-y-2 border-t border-zinc-900/60 pt-3.5">
                    <div className="flex justify-between items-center">
                      <button
                        onClick={() => setShowSnippets(!showSnippets)}
                        className="flex justify-between items-center text-[11px] font-bold uppercase tracking-wider text-zinc-400 hover:text-zinc-200 transition-colors flex-1"
                      >
                        <span className="flex items-center gap-1.5">
                          <BookOpen className="h-4 w-4 text-purple-400" />
                          Snippet Library Templates
                        </span>
                        <ChevronDown className={`h-4 w-4 text-zinc-500 transition-transform duration-200 ${showSnippets ? 'rotate-180' : ''}`} />
                      </button>
                      {showSnippets && (
                        <button onClick={saveSnippet} className="text-purple-400 hover:text-purple-300 font-bold lowercase text-xs flex items-center gap-0.5 ml-3 shrink-0">
                          + Save Current as Snippet
                        </button>
                      )}
                    </div>
                    {showSnippets && (
                      <div className="pt-1.5 animate-in fade-in slide-in-from-top-1 duration-200">
                        {snippets.length === 0 ? (
                          <p className="text-xs text-zinc-500 p-2 bg-zinc-900/20 border border-zinc-850 rounded-lg">No custom templates saved yet.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {snippets.map(s => (
                              <div
                                key={s.id}
                                onClick={() => setText(s.text)}
                                className="group flex items-center gap-1.5 text-xs h-7 px-3 bg-zinc-900/40 border border-zinc-800 hover:border-purple-800/35 hover:bg-zinc-800 hover:text-white rounded-full cursor-pointer select-none transition-all duration-200"
                                title={s.text}
                              >
                                <span>{s.title}</span>
                                <span
                                  onClick={(e) => deleteSnippet(s.id, e)}
                                  className="text-zinc-500 hover:text-red-400 opacity-0 group-hover:opacity-100 font-bold ml-1 text-[10px] transition-opacity duration-150"
                                  title="Delete template"
                                >
                                  ✕
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {preflight}
                  <div className="pt-3.5 border-t border-zinc-900 flex flex-wrap items-center justify-between gap-3.5 mt-2">
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span className="text-zinc-400 font-semibold">Takes Count:</span>
                      <Select
                        value={isSeedLocked ? '1' : takesCount.toString()}
                        onValueChange={(val) => setTakesCount(Number(val))}
                        disabled={isSeedLocked}
                      >
                        <SelectTrigger className="h-10 w-28 bg-zinc-900 border-zinc-855 text-zinc-200 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                          <SelectItem value="1" className="text-xs">1 Take</SelectItem>
                          <SelectItem value="2" className="text-xs">2 Takes</SelectItem>
                          <SelectItem value="3" className="text-xs">3 Takes</SelectItem>
                          <SelectItem value="4" className="text-xs">4 Takes</SelectItem>
                          <SelectItem value="5" className="text-xs">5 Takes</SelectItem>
                        </SelectContent>
                      </Select>

                      {isSeedLocked && (
                        <div className="flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-950/40 border border-amber-800/40 px-3 py-1.5 rounded-md">
                          <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                          <span>Locking a seed limits generation to one take. Unlock it to compare variations.</span>
                        </div>
                      )}
                    </div>

                    <Button
                      id="expressive-generate-btn" onClick={handleGenerate}
                      disabled={unavailable || !text.trim() || !!blocked}
                      className="btn-interactive-lift bg-purple-600 hover:bg-purple-700 text-white font-bold text-sm rounded-md min-w-[180px] h-10"
                    >
                      {isApiKeyMissing ? (
                        'API Key Required'
                      ) : rateLimitSeconds > 0 ? (
                        `Please wait ${rateLimitSeconds}s`
                      ) : isGenerating ? (
                        <>
                          <div className="mini-wave-container">
                            <span className="mini-wave-bar" />
                            <span className="mini-wave-bar" />
                            <span className="mini-wave-bar" />
                          </div>
                          Generating...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4 mr-1.5" />
                          {!isSeedLocked && takesCount > 1 ? `Generate ${takesCount} Takes` : 'Generate Take'}
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {longOpened && <LongformStudio hidden={activeTab!=='chunking'} settings={settings} disabled={unavailable||!!configIssue} voiceName={voice?.name||selectedVoiceId}
               projectId={activeProjectId} initialText={chunkText} initialJobId={initialJobId} transferId={transferId}
               onDraftChange={setLongDraft} onBusyChange={setLongBusy} creditLimit={creditCap} onCreditLimitChange={setCreditCap} onSaved={refreshWorkspace} onApiError={handleApiError}/>}

            {/* Tab: Dialogue */}
            {activeTab === 'dialogue' && (
              <Card className="border-zinc-800 bg-zinc-950/20">
                <CardHeader className="p-5 pb-3">
                  <CardTitle className="text-sm font-semibold">Multi-speaker dialogue editor</CardTitle>
                  {!zenMode && (
                    <CardDescription className="text-xs text-zinc-500 mt-1 leading-normal">
                      Construct dialogue lines with individual voices and mix them into a single audio file.
                    </CardDescription>
                  )}
                </CardHeader>
                <CardContent className="px-5 pb-5 pt-0 space-y-4">
                  <div className="space-y-3.5 max-h-[350px] overflow-y-auto pr-1">
                    {dialogueLines.map((line, idx) => (
                      <div
                        key={line.id}
                        className="flex gap-2 items-start bg-zinc-950/60 border border-zinc-900 rounded-lg p-2.5 relative group"
                        draggable
                        onDragStart={(e) => handleDragStart(e, idx)}
                        onDragEnter={(e) => handleDragEnter(e, idx)}
                        onDragEnd={handleDragEnd}
                        onDragOver={(e) => e.preventDefault()}
                      >
                        {/* Drag Handle */}
                        <div className="flex flex-col items-center justify-center pt-5 px-0.5 cursor-grab active:cursor-grabbing text-zinc-600 hover:text-zinc-400">
                          <GripVertical className="h-5 w-5" />
                        </div>

                        <div className="flex-1 space-y-2.5">
                          {/* Voice select */}
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-zinc-400 font-bold font-mono min-w-[36px]">#{idx + 1}</span>
                            <Select
                              value={line.voiceId}
                              onValueChange={(val) => updateDialogueLine(idx, 'voiceId', val)}
                            >
                              <SelectTrigger className="bg-zinc-900 border-zinc-855 text-xs h-8 w-44">
                                <SelectValue placeholder="Select speaker voice" />
                              </SelectTrigger>
                              <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-200">
                                {getDialogueLineVoices(line.voiceId).map(v => (
                                  <SelectItem key={v.voiceId} value={v.voiceId} className="text-xs">{v.name}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <Textarea
                            placeholder="Enter text spoken by this voice..."
                            className="bg-zinc-900 border-zinc-855 text-sm min-h-[60px] h-14 resize-y text-zinc-100 p-2.5 focus-visible:ring-purple-800"
                            value={line.text}
                            onChange={(e) => updateDialogueLine(idx, 'text', e.target.value)}
                          />
                        </div>

                        <div className="flex flex-col gap-1 mt-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => duplicateDialogueLine(idx)}
                            className="h-8 w-8 text-zinc-500 hover:text-purple-400 hover:bg-zinc-800/40 rounded-md transition-all"
                            title="Duplicate row"
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => removeDialogueLine(idx)}
                            className="h-8 w-8 text-zinc-500 hover:text-red-400 hover:bg-zinc-800/40 rounded-md transition-all"
                            disabled={dialogueLines.length <= 1}
                            title="Delete row"
                          >
                            <Trash className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {preflight}
                  <div className="flex flex-wrap gap-2 justify-between items-center pt-3.5 border-t border-zinc-900 mt-2">
                    <Button variant="outline" size="sm" onClick={addDialogueLine} className="bg-zinc-900 border-zinc-855 text-xs h-8 px-3 font-semibold">
                      <Plus className="h-3.5 w-3.5 mr-1" /> Add Speaker Row
                    </Button>
                    <Button
                      id="dialogue-generate-btn"
                      onClick={handleGenerate} disabled={unavailable||!!blocked||!dialogueLines.length||dialogueLines.some(line=>!line.text.trim()||!line.voiceId)}

                      className="btn-interactive-lift bg-purple-600 hover:bg-purple-700 text-white text-sm font-bold h-10 min-w-[150px]"
                    >
                      {isApiKeyMissing ? (
                        'API Key Required'
                      ) : isGenerating ? (
                        <>
                          <div className="mini-wave-container">
                            <span className="mini-wave-bar" />
                            <span className="mini-wave-bar" />
                            <span className="mini-wave-bar" />
                          </div>
                          Mixing Dialogue...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4 mr-1.5" />
                          Mix Dialogue
                        </>
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Tab: Voice-to-Voice (Speech-to-Speech) */}
            {activeTab === 'voice2voice' && (
              <Card className="border-zinc-800 bg-zinc-950/20">
                <CardHeader className="p-5 pb-3">
                  <CardTitle className="text-sm font-semibold flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span>Voice-to-Voice (Speech-to-Speech)</span>
                      <div className="flex items-center gap-1 p-0.5 bg-zinc-900 border border-zinc-800 rounded-md">
                        <button
                          type="button"
                          onClick={() => setStsMode('single')}
                          className={`px-2.5 py-0.5 text-xs font-semibold rounded transition-all ${
                            stsMode === 'single' ? 'bg-purple-600 text-white shadow' : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          Single
                        </button>
                        <button
                          type="button"
                          onClick={() => setStsMode('batch')}
                          className={`px-2.5 py-0.5 text-xs font-semibold rounded transition-all flex items-center gap-1 ${
                            stsMode === 'batch' ? 'bg-purple-600 text-white shadow' : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <Layers className="h-3 w-3" />
                          Batch ({stsBatchItems.length})
                        </button>
                      </div>
                    </div>
                  </CardTitle>
                  {!zenMode && (
                    <CardDescription className="text-xs text-zinc-500 mt-1 leading-normal">
                      Record or upload audio files. The AI will convert them to the selected target voice, preserving intonation, emotion, and pace.
                    </CardDescription>
                  )}
                </CardHeader>
                <CardContent className="px-5 pb-5 pt-0 space-y-4">
                  {stsMode === 'single' ? (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {/* Record section */}
                        <div className="border border-zinc-855 rounded-lg p-5 bg-zinc-900/30 flex flex-col items-center justify-center text-center space-y-3.5 min-h-[150px]">
                          <span className="text-sm font-semibold text-zinc-300">Option 1: Record from Microphone</span>

                          {isRecording ? (
                            <div className="flex flex-col items-center space-y-2.5">
                              <div className="flex items-center gap-1.5 px-3 py-1.5 bg-red-950/30 border border-red-800/40 rounded-full text-red-400 text-xs animate-pulse font-mono">
                                <span className="h-2 w-2 rounded-full bg-red-500 animate-ping" />
                                Recording: {Math.floor(recordingTime / 60)}:{(recordingTime % 60).toString().padStart(2, '0')}
                              </div>
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={stopRecording}
                                className="text-xs font-bold h-10 px-4 shadow-md"
                              >
                                <Trash className="h-3.5 w-3.5 mr-1" /> Stop & Save
                              </Button>
                            </div>
                          ) : (
                            <Button
                              onClick={startRecording}
                              className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold h-10 px-4 shadow-md transition-all active:translate-y-[1px]"
                            >
                              <Mic className="h-3.5 w-3.5 mr-1.5 animate-pulse" /> Start Recording
                            </Button>
                          )}
                        </div>

                        {/* Upload section with Drag & Drop */}
                        <div
                          onDragOver={handleStsDragOver}
                          onDragLeave={handleStsDragLeave}
                          onDrop={handleStsDrop}
                          onClick={() => document.getElementById('sts-file-upload')?.click()}
                          className={`border rounded-lg p-5 flex flex-col items-center justify-center text-center space-y-3.5 min-h-[150px] relative cursor-pointer transition-all duration-200 ${
                            isDraggingStsFile
                              ? 'border-purple-500 bg-purple-500/15 scale-[1.02] shadow-xl shadow-purple-500/20 ring-2 ring-purple-500/40'
                              : 'border-zinc-850 bg-zinc-900/30 hover:border-purple-600/50 hover:bg-purple-950/20 group'
                          }`}
                        >
                          <input
                            type="file"
                            id="sts-file-upload"
                            accept="audio/*"
                            onChange={handleStsFileChange}
                            className="hidden"
                          />

                          {isDraggingStsFile ? (
                            <div className="flex flex-col items-center space-y-2 pointer-events-none">
                              <Upload className="h-8 w-8 text-purple-400 animate-bounce" />
                              <span className="text-sm font-bold text-purple-300">Drop Audio File Here</span>
                              <span className="text-xs text-purple-400/80">WAV, MP3, M4A, AAC, OGG up to 10MB</span>
                            </div>
                          ) : (
                            <>
                              <div className="p-2.5 rounded-full bg-zinc-800/80 group-hover:bg-purple-900/40 group-hover:text-purple-400 text-zinc-400 transition-colors">
                                <Upload className="h-5 w-5" />
                              </div>
                              <div className="space-y-1">
                                <span className="text-sm font-semibold text-zinc-200 group-hover:text-purple-300 transition-colors block">
                                  Option 2: Drag & Drop or Click to Upload
                                </span>
                                <p className="text-xs text-zinc-500">Supports WAV, MP3, M4A up to 10MB</p>
                              </div>
                            </>
                          )}
                        </div>
                      </div>

                      {stsSourceAudioUrl && (
                        <div className="border border-purple-900/30 rounded-lg p-3.5 bg-purple-950/10 space-y-2.5">
                          <div className="flex justify-between items-center text-xs">
                            <div className="flex items-center gap-2 overflow-hidden">
                              <Volume2 className="h-4 w-4 text-purple-400 shrink-0" />
                              <span className="font-semibold text-zinc-200 truncate">
                                {stsFileName || 'Source Audio Preview'}
                              </span>
                              {stsFileType && (
                                <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-purple-900/50 text-purple-300 rounded border border-purple-700/40 uppercase shrink-0">
                                  {stsFileType}
                                </span>
                              )}
                              {stsFileSizeFormatted && (
                                <span className="text-[10px] text-zinc-500 shrink-0 font-mono">
                                  ({stsFileSizeFormatted})
                                </span>
                              )}
                            </div>
                            <Button
                              variant="link"
                              size="sm"
                              onClick={handleClearStsSource}
                              className="h-auto p-0 text-red-400 hover:text-red-300 text-xs font-semibold shrink-0"
                            >
                              Clear
                            </Button>
                          </div>
                          <audio src={stsSourceAudioUrl} controls className="w-full h-9 bg-zinc-900 rounded" />
                        </div>
                      )}
                    </>
                  ) : (
                    /* Batch Mode UI */
                    <div className="space-y-4">
                      {/* Batch Dropzone */}
                      <div
                        onDragOver={handleStsDragOver}
                        onDragLeave={handleStsDragLeave}
                        onDrop={handleStsDrop}
                        onClick={() => document.getElementById('sts-batch-file-upload')?.click()}
                        className={`border rounded-lg p-5 flex flex-col items-center justify-center text-center space-y-2.5 min-h-[130px] relative cursor-pointer transition-all duration-200 ${
                          isDraggingStsFile
                            ? 'border-purple-500 bg-purple-500/15 scale-[1.01] ring-2 ring-purple-500/40'
                            : 'border-zinc-850 bg-zinc-900/30 hover:border-purple-600/50 hover:bg-purple-950/20 group'
                        }`}
                      >
                        <input
                          type="file"
                          id="sts-batch-file-upload"
                          accept="audio/*"
                          multiple
                          onChange={handleStsBatchFileChange}
                          className="hidden"
                        />
                        <div className="p-2.5 rounded-full bg-zinc-800/80 group-hover:bg-purple-900/40 group-hover:text-purple-400 text-zinc-400 transition-colors">
                          <FolderOpen className="h-5 w-5" />
                        </div>
                        <div className="space-y-0.5">
                          <span className="text-sm font-semibold text-zinc-200 group-hover:text-purple-300 transition-colors block">
                            Drag & Drop Multiple Files or Click to Browse
                          </span>
                          <p className="text-xs text-zinc-500">Upload up to 30 audio files (WAV, MP3, M4A up to 10MB each)</p>
                        </div>
                      </div>

                      {/* Batch Queue Section */}
                      {stsBatchItems.length > 0 && (
                        <div className="space-y-3 pt-2">
                          {/* Batch Controls Header */}
                          <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-zinc-900/60 border border-zinc-850 rounded-lg">
                            <div className="flex items-center gap-3">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => handleToggleSelectAllZip(!stsBatchItems.every(it => it.selectedForZip))}
                                className="h-7 px-2 text-xs font-semibold text-zinc-400 hover:text-white gap-1.5"
                              >
                                {stsBatchItems.every(it => it.selectedForZip) ? (
                                  <CheckSquare className="h-4 w-4 text-purple-400" />
                                ) : (
                                  <Square className="h-4 w-4 text-zinc-500" />
                                )}
                                Select All for ZIP
                              </Button>
                              <span className="text-xs text-zinc-500">
                                Queue: <strong className="text-zinc-200">{stsBatchItems.length}</strong> | Done: <strong className="text-green-400">{stsBatchItems.filter(it => it.status === 'success').length}</strong>
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              {stsBatchItems.some(it => it.status === 'success') && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={handleDownloadBatchZip}
                                  className="bg-purple-950/40 border-purple-800/40 hover:bg-purple-900/60 text-purple-300 text-xs font-semibold h-8 gap-1.5"
                                >
                                  <FolderArchive className="h-3.5 w-3.5 text-purple-400" />
                                  Download Selected ZIP ({stsBatchItems.filter(it => it.selectedForZip && it.status === 'success').length})
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={handleClearAllBatchItems}
                                disabled={isProcessingBatch}
                                className="h-8 px-2.5 text-xs text-zinc-400 hover:text-red-400"
                              >
                                Clear Queue
                              </Button>
                            </div>
                          </div>

                          {/* Real-time Progress Bar */}
                          {isProcessingBatch && (
                            <div className="p-3 bg-purple-950/30 border border-purple-800/40 rounded-lg space-y-2">
                              <div className="flex justify-between items-center text-xs text-purple-300 font-medium">
                                <div className="flex items-center gap-2">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" />
                                  <span>
                                    Processing file {currentBatchIndex + 1} of {stsBatchItems.length}: <strong className="text-white">{stsBatchItems[currentBatchIndex]?.fileName}</strong>
                                  </span>
                                </div>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={handleSkipCurrentBatchItem}
                                  className="h-6 px-2 text-[10px] bg-purple-900/40 border-purple-700/50 text-purple-200 hover:bg-purple-800"
                                >
                                  <SkipForward className="h-3 w-3 mr-1" /> Stop after file
                                </Button>
                              </div>
                              <div className="h-1.5 w-full bg-zinc-900 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-purple-500 transition-all duration-300"
                                  style={{ width: `${((currentBatchIndex + 1) / stsBatchItems.length) * 100}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {/* Batch Items List */}
                          <div className="space-y-2.5 max-h-[500px] overflow-y-auto pr-1">
                            {stsBatchItems.map((item, idx) => (
                              <div
                                key={item.id}
                                className={`p-3 rounded-lg border transition-all space-y-2 ${
                                  item.status === 'processing'
                                    ? 'border-purple-500 bg-purple-950/20 ring-1 ring-purple-500/30'
                                    : item.status === 'success'
                                    ? 'border-zinc-800 bg-zinc-900/40'
                                    : item.status === 'error'
                                    ? 'border-red-900/40 bg-red-950/10'
                                    : 'border-zinc-850 bg-zinc-950/40'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 overflow-hidden">
                                    <button
                                      type="button"
                                      onClick={() => handleToggleSelectItemZip(item.id)}
                                      className="text-zinc-400 hover:text-white"
                                    >
                                      {item.selectedForZip ? (
                                        <CheckSquare className="h-4 w-4 text-purple-400 shrink-0" />
                                      ) : (
                                        <Square className="h-4 w-4 text-zinc-600 shrink-0" />
                                      )}
                                    </button>
                                    <span className="font-mono text-zinc-500 text-[10px]">#{idx + 1}</span>
                                    <span className="font-semibold text-zinc-200 truncate">{item.fileName}</span>
                                    <span className="text-[10px] text-zinc-500 font-mono">({item.fileSizeFormatted})</span>
                                  </div>

                                  <div className="flex items-center gap-2 shrink-0">
                                    {/* Status Badge */}
                                    {item.status === 'pending' && (
                                      <span className="px-2 py-0.5 text-[10px] bg-zinc-800 text-zinc-400 rounded font-medium">
                                        Pending
                                      </span>
                                    )}
                                    {item.status === 'processing' && (
                                      <span className="px-2 py-0.5 text-[10px] bg-purple-900/60 text-purple-300 rounded font-semibold animate-pulse flex items-center gap-1">
                                        <Loader2 className="h-3 w-3 animate-spin" /> Converting
                                      </span>
                                    )}
                                    {item.status === 'success' && (
                                      <span className={`px-2 py-0.5 text-[10px] rounded font-semibold ${
                                        item.approved
                                          ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-600/50'
                                          : 'bg-green-950/60 text-green-300 border border-green-800/40'
                                      }`}>
                                        {item.approved ? '✓ Approved' : 'Done'} ({item.result?.voiceName})
                                      </span>
                                    )}
                                    {item.status === 'error' && (
                                      <span className="px-2 py-0.5 text-[10px] bg-red-950/60 text-red-300 border border-red-800/40 rounded font-semibold truncate max-w-[150px]">
                                        Failed
                                      </span>
                                    )}

                                    {/* Per-item Voice Override dropdown */}
                                    <DropdownMenu>
                                      <DropdownMenuTrigger asChild>
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-6 px-1.5 text-[10px] text-zinc-400 hover:text-zinc-200"
                                          title="Override Target Voice for this file"
                                        >
                                          <Settings className="h-3 w-3 mr-1" />
                                          {voices.find(v => v.voiceId === (item.overrideVoiceId || selectedVoiceId))?.name || 'Voice'}
                                        </Button>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end" className="bg-zinc-900 border-zinc-800 text-xs max-h-48 overflow-y-auto">
                                        {voices.map(v => (
                                          <DropdownMenuItem
                                            key={v.voiceId}
                                            onClick={() =>
                                              setStsBatchItems(prev =>
                                                prev.map(it => (it.id === item.id ? { ...it, overrideVoiceId: v.voiceId } : it))
                                              )
                                            }
                                            className="cursor-pointer"
                                          >
                                            {v.name}
                                          </DropdownMenuItem>
                                        ))}
                                      </DropdownMenuContent>
                                    </DropdownMenu>

                                    {/* Approve / Regenerate Buttons */}
                                    {item.status === 'success' && (
                                      <>
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          onClick={() => handleToggleApproved(item.id)}
                                          className={`h-6 px-2 text-[10px] border transition-all ${
                                            item.approved
                                              ? 'bg-emerald-950/60 border-emerald-700/50 text-emerald-300 hover:bg-emerald-950/80'
                                              : 'bg-zinc-900 border-zinc-750 text-zinc-400 hover:text-emerald-300'
                                          }`}
                                          title={item.approved ? 'Unmark as approved' : 'Mark as good take'}
                                        >
                                          <CircleCheckBig className={`h-3 w-3 mr-1 ${item.approved ? 'text-emerald-400' : ''}`} />
                                          {item.approved ? 'Approved' : 'Approve'}
                                        </Button>
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          disabled={unavailable||!!configIssue}
                                          onClick={() => handleRegenerateBatchItem(item.id)}
                                          className="h-6 px-2 text-[10px] bg-zinc-900 border-zinc-750 text-zinc-300 hover:text-purple-300"
                                          title="Regenerate single file"
                                        >
                                          {regeneratingItemId === item.id ? (
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                          ) : (
                                            <>
                                              <RotateCw className="h-3 w-3 mr-1" /> Regen
                                            </>
                                          )}
                                        </Button>
                                      </>
                                    )}

                                    {/* Remove button */}
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      onClick={() => handleRemoveBatchItem(item.id)}
                                      disabled={isProcessingBatch}
                                      className="h-6 w-6 text-zinc-500 hover:text-red-400"
                                    >
                                      <Trash className="h-3 w-3" />
                                    </Button>
                                  </div>
                                </div>

                                {/* Error Message if any */}
                                {item.status === 'error' && item.errorMsg && (
                                  <div className="text-[11px] text-red-400 bg-red-950/30 p-2 rounded border border-red-900/40">
                                    {item.errorMsg}
                                  </div>
                                )}

                                {/* A/B Comparison Players for successful items */}
                                {item.status === 'success' && item.result && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-zinc-855/60">
                                    <div className="space-y-1">
                                      <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500">
                                        Source: {item.fileName}
                                      </span>
                                      <audio
                                        src={item.sourceUrl}
                                        onPlay={e => handleGlobalAudioPlay(e.currentTarget)}
                                        controls
                                        className="w-full h-7 bg-zinc-950 rounded text-xs"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <span className="text-[9px] font-bold uppercase tracking-wider text-purple-400 flex items-center justify-between">
                                        <span>Result: {item.result.voiceName}</span>
                                        <a
                                          href={item.result.audioUrl}
                                          download={item.result.filename}
                                          className="text-purple-400 hover:underline flex items-center gap-0.5"
                                        >
                                          <Download className="h-2.5 w-2.5" /> Save
                                        </a>
                                      </span>
                                      <audio
                                        src={item.result.audioUrl}
                                        onPlay={e => handleGlobalAudioPlay(e.currentTarget)}
                                        controls
                                        className="w-full h-7 bg-zinc-950 rounded text-xs"
                                      />
                                    </div>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-zinc-400">ElevenLabs bills for audio duration. Exact credits unknown.</p>
                  <div className="pt-3.5 border-t border-zinc-900 flex flex-col sm:flex-row justify-between items-center gap-3.5 mt-2">
                    <div className="flex flex-wrap items-center gap-4">

                      <div className="flex items-center gap-2.5">
                        <Switch
                          id="noise-switch"
                          checked={removeBackgroundNoise}
                          onCheckedChange={setRemoveBackgroundNoise}
                        />
                        <Label htmlFor="noise-switch" className="text-xs text-zinc-400 cursor-pointer select-none font-medium">
                          Remove background noise
                        </Label>
                      </div>
                    </div>

                    {stsMode === 'single' ? (
                      <Button
                        id="voice2voice-generate-btn" disabled={unavailable||!!configIssue||!stsSourceAudioBase64||isRecording}
                        onClick={handleGenerateSTS}
                        className="btn-interactive-lift bg-purple-600 hover:bg-purple-700 text-white font-bold text-sm rounded-md min-w-[180px] h-10 w-full sm:w-auto"
                      >
                        {isApiKeyMissing ? (
                          'API Key Required'
                        ) : isConvertingSTS ? (
                          <>
                            <div className="mini-wave-container">
                              <span className="mini-wave-bar" />
                              <span className="mini-wave-bar" />
                              <span className="mini-wave-bar" />
                            </div>
                            Converting...
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-4 w-4 mr-1.5" />
                            Convert Voice
                          </>
                        )}
                      </Button>
                    ) : (
                      <Button
                        disabled={unavailable||!!configIssue||!stsBatchItems.some(t=>t.status!=='success')}
                        onClick={handleProcessBatch}
                        className="btn-interactive-lift bg-purple-600 hover:bg-purple-700 text-white font-bold text-sm rounded-md min-w-[200px] h-10 w-full sm:w-auto"
                      >
                        {isApiKeyMissing ? (
                          'API Key Required'
                        ) : isProcessingBatch ? (
                          <>
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            Processing Batch...
                          </>
                        ) : (
                          <>
                            <Sparkles className="h-4 w-4 mr-1.5" />
                            Convert Batch ({stsBatchItems.length} Files)
                          </>
                        )}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Current result feedback */}
            {currentResult && currentResult.type===(isDialogue?'dialogue':isSts?'sts':activeTab==='expressive'?'tts':'') && (
              <Card className="border-purple-900/40 bg-zinc-950/80 shadow-md overflow-hidden">
                <CardHeader className="py-3 flex flex-row items-center justify-between border-b border-zinc-900">
                  <div className="flex items-center gap-2">
                    <FileAudio className="h-4 w-4 text-purple-400" />
                    <CardTitle className="text-xs font-bold text-zinc-200">
                      {currentResult.type === 'sts' ? 'Voice-to-Voice A/B Comparison' : 'Active Render Output'}
                    </CardTitle>
                  </div>
                  <div className="flex items-center gap-2">
                    {currentResult.type === 'sts' && (
                      <span className="text-[10px] font-medium bg-purple-950/60 text-purple-300 px-2 py-0.5 rounded border border-purple-800/40">
                        {models.find(m => m.model_id === currentResult.modelId)?.name || currentResult.modelId}
                      </span>
                    )}
                    <div className="text-[10px] font-mono text-zinc-500 bg-zinc-900 px-2 py-0.5 rounded border border-zinc-800">
                      ID: {currentResult.id}
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="py-4 space-y-4">                  <Timings item={currentResult}/>
                  {currentResult.type === 'sts' ? (
                    /* Voice-to-Voice A/B Comparison View */
                    <div className="space-y-3">
                      {/* Original Audio Track */}
                      {stsSourceAudioUrl ? (
                        <div className="bg-zinc-900/40 border border-zinc-850 rounded-lg p-3 space-y-2">
                          <div className="flex justify-between items-center text-xs">
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-bold text-[10px] uppercase tracking-wider">
                                Before (Source Audio)
                              </span>
                              {stsFileName && (
                                <span className="text-zinc-400 font-mono text-[11px] truncate max-w-[200px]">
                                  {stsFileName}
                                </span>
                              )}
                              {stsFileSizeFormatted && (
                                <span className="text-zinc-500 text-[10px] font-mono">({stsFileSizeFormatted})</span>
                              )}
                            </div>
                          </div>
                          <audio
                            ref={stsSourceAudioRef}
                            src={stsSourceAudioUrl}
                            onPlay={handleSourceAudioPlay}
                            controls
                            className="w-full h-8 bg-zinc-950 rounded"
                          />
                        </div>
                      ) : (
                        <div className="text-xs text-zinc-500 italic p-2 bg-zinc-900/20 border border-zinc-900 rounded">
                          (Original source audio expired or cleared)
                        </div>
                      )}

                      {/* Visual Transformation Indicator */}
                      <div className="flex items-center justify-center gap-2 my-1">
                        <div className="h-[1px] bg-purple-900/40 flex-1" />
                        <div className="flex items-center gap-1.5 bg-purple-950/40 border border-purple-800/40 text-purple-300 px-2.5 py-1 rounded-full text-[10px] font-semibold">
                          <Sparkles className="h-3 w-3 text-purple-400 animate-pulse" />
                          <span>Converted to: <strong className="text-white">{currentResult.voiceName}</strong></span>
                        </div>
                        <div className="h-[1px] bg-purple-900/40 flex-1" />
                      </div>

                      {/* Converted Result Audio Track */}
                      <div className="bg-purple-950/20 border border-purple-900/40 rounded-lg p-3 space-y-2">
                        <div className="flex justify-between items-center text-xs">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded bg-purple-900/60 text-purple-200 font-bold text-[10px] uppercase tracking-wider border border-purple-700/50">
                              After (Transformed Voice)
                            </span>
                            <span className="text-purple-300 font-medium text-[11px]">
                              {currentResult.voiceName}
                            </span>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => triggerBrowserDownload(currentResult.filename, currentResult.audioUrl)}
                            className="bg-zinc-900 border-zinc-750 hover:bg-purple-900/40 text-purple-300 text-xs font-semibold h-7 px-2.5 gap-1"
                          >
                            <Download className="h-3 w-3" />
                            Save Result
                          </Button>
                        </div>
                        <audio
                          ref={stsResultAudioRef}
                          src={currentResult.audioUrl}
                          onPlay={handleResultAudioPlay}
                          controls
                          className="w-full h-8 bg-zinc-950 rounded"
                        />
                      </div>
                    </div>
                  ) : activeTab !== 'voice2voice' && currentTakesResults.length > 1 ? (
                    /* Multi-Take Comparison Panel if >1 takes were generated */
                    <div className="space-y-3.5">
                      <div className="p-3 bg-purple-950/20 border border-purple-900/40 rounded-lg flex flex-wrap justify-between items-center gap-2">
                        <div>
                          <h3 className="text-xs font-bold text-purple-200 flex items-center gap-1.5 uppercase tracking-wider">
                            <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                            Generated {currentTakesResults.length} Variations (Different Seeds)
                          </h3>
                          <p className="text-[11px] text-zinc-400 mt-0.5">
                            Listen to all takes below. Lock your favorite seed or save the audio file.
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5">
                        {currentTakesResults.map((take, idx) => (
                          <div key={take.id} className="p-3 bg-zinc-900/50 border border-zinc-800 rounded-lg space-y-2">
                            <div className="flex justify-between items-center text-xs">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 bg-purple-900/60 text-purple-300 font-bold text-[10px] rounded border border-purple-700/50">
                                  Take #{idx + 1}
                                </span>
                                <span className="text-zinc-400 font-mono text-[11px]">
                                  Seed: <strong className="text-zinc-200">{take.seed ?? 'N/A'}</strong>
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                {take.seed !== null && take.seed !== undefined && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                      setSeed(String(take.seed));
                                      setIsSeedLocked(true);
                                      toast.success(`Seed ${take.seed} locked for future generations!`);
                                    }}
                                    className="h-6 px-2 text-[10px] bg-purple-950/40 border-purple-800/50 text-purple-300 hover:bg-purple-900/60 gap-1"
                                    title="Lock & use this seed for future generations"
                                  >
                                    <Lock className="h-3 w-3 text-purple-400" /> Lock Seed
                                  </Button>
                                )}

                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => triggerBrowserDownload(take.filename, take.audioUrl)}
                                  className="h-6 px-2 text-[10px] bg-zinc-950 border-zinc-800 text-zinc-300 hover:text-white gap-1"
                                >
                                  <Download className="h-3 w-3" /> Save
                                </Button>
                              </div>
                            </div>

                            <audio src={take.audioUrl} controls className="w-full h-7 bg-zinc-950 rounded" onPlay={e => handleGlobalAudioPlay(e.currentTarget)} />
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    /* Standard Single View */
                    <>
                      <div className="text-xs bg-zinc-900/40 border border-zinc-900 rounded p-2.5 leading-relaxed text-zinc-400 relative group">
                        <div className="flex justify-between items-center mb-1.5">
                          <span className="font-bold text-zinc-300 text-[10px] uppercase tracking-wider">Generated Text</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleCopyText(currentResult.id, currentResult.text)}
                            className="h-6 w-6 text-zinc-500 hover:text-white hover:bg-zinc-800 transition-all opacity-0 group-hover:opacity-100 focus:opacity-100"
                            title="Copy text to clipboard"
                          >
                            {copiedId === currentResult.id ? <Check className="h-3 w-3 text-green-400" /> : <Copy className="h-3 w-3" />}
                          </Button>
                        </div>
                        <div className="pr-4 whitespace-pre-wrap">{currentResult.text}</div>
                      </div>

                      {/* Audio Controls */}
                      <div className="flex flex-col sm:flex-row items-center gap-3 bg-zinc-900/60 border border-zinc-800 rounded-lg p-3">
                        <audio src={currentResult.audioUrl} controls className="w-full h-8" onPlay={e => handleGlobalAudioPlay(e.currentTarget)} />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => triggerBrowserDownload(currentResult.filename, currentResult.audioUrl)}
                          className="bg-zinc-950 border-zinc-800 hover:bg-zinc-800 text-xs font-semibold shrink-0 h-8 gap-1"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Save File
                        </Button>
                      </div>
                    </>
                  )}

                  {/* Metadata Stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2 text-center">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">Latency</div>
                      <div className="text-xs font-semibold text-zinc-300 mt-0.5">{currentResult.processingTimeMs}ms</div>
                    </div>
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2 text-center">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">
                        {currentResult.type === 'sts' ? 'Noise Removal' : 'Reported credits'}
                      </div>
                      <div className="text-xs font-semibold text-zinc-300 mt-0.5">
                        {currentResult.type === 'sts'
                          ? (removeBackgroundNoise ? 'Enabled' : 'Disabled')
                          : (currentResult.characterCost !== null ? `${currentResult.characterCost} credits` : 'N/A')}
                      </div>
                    </div>
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2 text-center">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">File Size</div>
                      <div className="text-xs font-semibold text-zinc-300 mt-0.5">
                        {(currentResult.sizeBytes / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <div className="bg-zinc-900/40 border border-zinc-900 rounded p-2 text-center">
                      <div className="text-[9px] uppercase tracking-wider text-zinc-500 font-bold">
                        {currentResult.type === 'sts' ? 'Stability / Similarity' : 'Seed Used'}
                      </div>
                      <div className="text-xs font-mono font-semibold text-zinc-300 mt-0.5 flex items-center justify-center gap-1">
                        {currentResult.type === 'sts'
                          ? `${Math.round(stability * 100)}% / ${Math.round(similarityBoost * 100)}%`
                          : (
                            <>
                              <span>{currentResult.seed ?? 'N/A'}</span>
                              {currentResult.seed !== null && currentResult.seed !== undefined && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-4 w-4 text-zinc-500 hover:text-purple-300 p-0 ml-0.5"
                                  title="Lock & use this seed for next generations"
                                  onClick={() => {
                                    setSeed(String(currentResult.seed));
                                    setIsSeedLocked(true);
                                    toast.success(`Seed ${currentResult.seed} locked!`);
                                  }}
                                >
                                  <Lock className="h-2.5 w-2.5" />
                                </Button>
                              )}
                            </>
                          )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </div>

        {/* FULL WIDTH - Tab: Assembly */}
        {activeTab === 'assembly' && (
          <div className="lg:col-span-12 space-y-4 animate-in fade-in duration-300">
            <div className="flex justify-between items-center border-b border-zinc-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-zinc-200">Audio Editor & Stitcher</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Combine and stitch multiple generated audio clips together locally.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Side: Available Audio Clips */}
              <div className="lg:col-span-5 space-y-3">
                <Card className="border-zinc-800 bg-zinc-950/40">
                  <CardHeader className="p-5 pb-3 border-b border-zinc-900 flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                      Available Speech Clips ({filteredAvailableClips.length})
                    </CardTitle>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowStarredClipsOnly(prev => !prev)}
                      className={`h-7 px-2.5 text-xs font-semibold rounded-md transition-all gap-1.5 ${
                        showStarredClipsOnly
                          ? 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 hover:bg-yellow-500/20'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/40 border border-transparent'
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${showStarredClipsOnly ? 'fill-yellow-400' : ''}`} />
                      {showStarredClipsOnly ? "Starred Only" : "Show Starred"}
                    </Button>
                  </CardHeader>
                  <CardContent className="p-0">
                    <ScrollArea className="h-[480px]">
                      {filteredAvailableClips.length === 0 ? (
                        <div className="p-8 text-center text-xs text-zinc-650">
                          {showStarredClipsOnly
                            ? 'No starred speech clips in this project workspace.'
                            : 'No audio recordings available in this project workspace. Generate some speech first.'}
                        </div>
                      ) : (
                        <div className="divide-y divide-zinc-900/60">
                          {filteredAvailableClips.map((item) => (
                            <div key={item.id} className="p-3.5 px-4 hover:bg-zinc-900/40 flex items-center justify-between gap-3 text-xs">
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => toggleStarredTake(item.id)}
                                className={`h-7 w-7 transition-colors rounded-md shrink-0 p-0 ${
                                  starredTakeIds.includes(item.id)
                                    ? 'text-yellow-400 hover:text-yellow-300'
                                    : 'text-zinc-500 hover:text-yellow-400 hover:bg-zinc-900/60'
                                }`}
                                title={starredTakeIds.includes(item.id) ? "Unstar take" : "Star take"}
                              >
                                <Star className={`h-3.5 w-3.5 ${starredTakeIds.includes(item.id) ? 'fill-yellow-400' : ''}`} />
                              </Button>

                              <div className="min-w-0 flex-1 space-y-1">
                                <div className="text-xs text-zinc-400 font-mono flex items-center gap-1.5">
                                  <span className="text-purple-400 font-bold">{item.voiceName}</span>
                                  <span>•</span>
                                  <span>{new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                                </div>
                                <p className="text-zinc-300 line-clamp-2 break-words font-sans text-xs" title={item.text}>{item.text}</p>
                              </div>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setAssemblyQueue(prev => [...prev, item])}
                                className="h-8 px-3 border-zinc-850 bg-zinc-900 text-xs font-bold text-zinc-300 hover:text-white"
                              >
                                <Plus className="h-3.5 w-3.5 mr-1" /> Add
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                    </ScrollArea>
                  </CardContent>
                </Card>
              </div>

              {/* Right Side: Assembly Queue */}
              <div className="lg:col-span-7 space-y-4">
                <Card className="border-zinc-800 bg-zinc-950/40">
                  <CardHeader className="p-5 pb-3 border-b border-zinc-900 flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-sm font-semibold uppercase tracking-wider text-zinc-300">
                      Assembly Stitching Queue ({assemblyQueue.length} items)
                    </CardTitle>
                    {assemblyQueue.length > 0 && (
                      <Button
                        variant="link"
                        size="sm"
                        onClick={() => setAssemblyQueue([])}
                        className="h-auto p-0 text-xs text-red-400 hover:text-red-300 font-bold"
                      >
                        Clear Queue
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent className="p-0">
                    <div className="flex flex-wrap gap-2 p-3 items-center text-xs text-zinc-400">
                      {project ? <>
                        <Button size="sm" variant="outline" disabled={assemblyQueue.some(i=>i.projectId!==project.id)} onClick={saveSequence}>Save sequence</Button>
                        <Button size="sm" variant="outline" disabled={!project.assembly?.ids.length} onClick={openSequence}>Open saved</Button>
                        {assemblyQueue.some(i=>i.projectId!==project.id)?'Use clips from the same project to save.':'Included in your project ZIP after saving.'}
                      </>:'Select a project to save the sequence and pause with its clips.'}
                    </div>
                    <ScrollArea className="h-[360px] border-b border-zinc-900">
                      {assemblyQueue.length === 0 ? (
                        <div className="p-12 text-center text-xs text-zinc-600 flex flex-col items-center justify-center gap-2">
                          <FileAudio className="h-8 w-8 text-zinc-800 animate-pulse" />
                          <span>Queue is empty. Click &quot;Add&quot; on the left clips list to stack items.</span>
                        </div>
                      ) : (
                        <div className="divide-y divide-zinc-900/60">
                          {assemblyQueue.map((item, idx) => (
                            <div key={`${item.id}-${idx}`} className="p-3.5 px-4 flex items-center justify-between gap-3 text-xs bg-zinc-950/40">
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <span className="font-mono text-zinc-500 text-xs font-bold w-4">{idx + 1}.</span>
                                <div className="min-w-0 flex-1">
                                  <div className="text-[10px] text-purple-400 font-bold">{item.voiceName}</div>
                                  <p className="text-zinc-200 line-clamp-2 break-words text-xs" title={item.text}>{item.text}</p>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  disabled={idx === 0}
                                  onClick={() => {
                                    const nextQ = [...assemblyQueue];
                                    const temp = nextQ[idx];
                                    nextQ[idx] = nextQ[idx - 1];
                                    nextQ[idx - 1] = temp;
                                    setAssemblyQueue(nextQ);
                                  }}
                                  className="h-8 w-8 text-zinc-500 hover:text-white disabled:opacity-30 hover:bg-zinc-800/40 rounded-md transition-all"
                                >
                                  ▲
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  disabled={idx === assemblyQueue.length - 1}
                                  onClick={() => {
                                    const nextQ = [...assemblyQueue];
                                    const temp = nextQ[idx];
                                    nextQ[idx] = nextQ[idx + 1];
                                    nextQ[idx + 1] = temp;
                                    setAssemblyQueue(nextQ);
                                  }}
                                  className="h-8 w-8 text-zinc-500 hover:text-white disabled:opacity-30 hover:bg-zinc-800/40 rounded-md transition-all"
                                >
                                  ▼
                                </Button>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => {
                                    const nextQ = [...assemblyQueue];
                                    nextQ.splice(idx, 1);
                                    setAssemblyQueue(nextQ);
                                  }}
                                  className="h-8 w-8 text-zinc-500 hover:text-red-400 hover:bg-zinc-800/40 rounded-md transition-all"
                                >
                                  <X className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </ScrollArea>

                    <div className="p-5 space-y-4">
                      {/* Silence pause input */}
                      <div className="space-y-2">
                        <div className="flex justify-between items-center text-xs">
                          <span className="text-zinc-300 font-semibold text-[13px]">Silence Pause Gap between clips</span>
                          <span className="text-zinc-200 font-mono font-medium bg-zinc-900/60 px-1.5 py-0.5 rounded border border-zinc-800/40">{assemblyPauseMs} ms</span>
                        </div>
                        <Slider
                          aria-label="Pause between clips" value={[assemblyPauseMs]}
                          onValueChange={(val) => setAssemblyPauseMs(val[0])}
                          max={5000}
                          min={0}
                          step={100}
                          className="[&>.relative>.bg-primary]:bg-purple-500 mt-1"
                        />
                      </div>

                      <Button
                        onClick={handleMergeAudio}
                        disabled={isMergingAudio || assemblyQueue.length < 2}
                        className="w-full btn-interactive-lift bg-purple-600 hover:bg-purple-700 text-white font-bold text-sm h-10 rounded-md gap-1.5"
                      >
                        {isMergingAudio ? (
                          <>
                            <div className="mini-wave-container">
                              <span className="mini-wave-bar" />
                              <span className="mini-wave-bar" />
                              <span className="mini-wave-bar" />
                            </div>
                            Stitching buffer...
                          </>
                        ) : (
                          <>
                            <FileAudio className="h-4 w-4" />
                            Merge & Download WAV File
                          </>
                        )}
                      </Button>
                      {assemblyQueue.length < 2 && (
                        <p className="text-xs text-zinc-500 text-center">Add at least 2 audio clips to enable stitching.</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        )}

        {/* FULL WIDTH - Tab: History */}
        {activeTab === 'history' && (
          <div className="col-span-1 @4xl:col-span-12 space-y-4 min-w-0">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <h2 className="text-lg font-semibold">History · {matchedHistory.length} recordings</h2>
              <Input aria-label="Search history" value={historySearch} onChange={e=>{setHistorySearch(e.target.value);setHistoryLimit(24)}} placeholder="Search text, voice, model or request ID" className="max-w-sm"/>
            </div>
            <p className="text-xs text-zinc-400">Saved in this browser. Export a ZIP before changing devices or clearing site data.</p>
            {matchedHistory.length===0&&displayedHistory.length>0&&<p>No recordings matched your search.</p>}

            {displayedHistory.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-12 border border-zinc-850 rounded-lg bg-zinc-900/20 text-center gap-2">
                <FileAudio className="h-8 w-8 text-zinc-650" />
                <div className="text-sm font-semibold text-zinc-450">No Generations Yet</div>
                <div className="text-xs text-zinc-600 max-w-[280px]">
                  {activeProjectId
                    ? 'No generations inside this project yet. Switch to another project or generate some audio.'
                    : 'Generate some speech, dialogue, or stitched chunks to see them appear in your local history logs.'}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {historyGroups.slice(0,historyLimit).map((group) => {
                  if (!group.isGroup) {
                    const item = group.items[0];
                    return (
                      <Card key={item.id} className="border-zinc-850 bg-zinc-950/40 relative flex flex-col justify-between group/card hover:border-purple-900/40 hover:shadow-lg hover:shadow-purple-950/10 transition-all duration-300 [content-visibility:auto] [contain-intrinsic-size:auto_180px]">
                        <CardHeader className="py-3 flex flex-row items-center justify-between border-b border-zinc-900 space-y-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`h-2 w-2 rounded-full ${item.type === 'dialogue' ? 'bg-blue-400' : item.type === 'chunked' ? 'bg-yellow-400' : item.type === 'sts' || item.type === 'sts-batch' ? 'bg-purple-400' : 'bg-green-400'}`} />
                            <span className="text-[11px] font-bold text-zinc-400 capitalize">
                              {item.type === 'sts-batch' ? 'Voice Batch' : item.type === 'sts' ? 'Voice Conversion' : item.type} Take
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[9px] font-mono text-zinc-500">
                              {new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => toggleStarredTake(item.id)}
                              className={`h-5 w-5 transition-colors rounded ${
                                starredTakeIds.includes(item.id)
                                  ? 'text-yellow-400 hover:text-yellow-300'
                                  : 'text-zinc-500 hover:text-yellow-400 hover:bg-zinc-900/60'
                              }`}
                              title={starredTakeIds.includes(item.id) ? "Unstar take" : "Star take"}
                            >
                              <Star className={`h-3 w-3 ${starredTakeIds.includes(item.id) ? 'fill-yellow-400' : ''}`} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteHistoryItem(item.id)}
                              className="h-5 w-5 text-zinc-500 hover:text-red-400 hover:bg-zinc-900/60 transition-colors rounded"
                              title="Delete generation take"
                            >
                              <Trash className="h-3 w-3" />
                            </Button>
                          </div>
                        </CardHeader>

                        <CardContent className="py-3 space-y-3">
                          <div className="text-xs text-zinc-300 leading-relaxed line-clamp-3 bg-zinc-900/30 border border-zinc-900 p-2 rounded relative group/text pr-8">
                            <div>{item.text}</div>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleCopyText(item.id, item.text)}
                              className="h-6 w-6 text-zinc-500 hover:text-white hover:bg-zinc-800 transition-all absolute right-1 top-1 opacity-40 group-hover/text:opacity-100 focus:opacity-100"
                              title="Copy text"
                            >
                              {copiedId === item.id ? <Check className="h-3 w-3 text-green-400" /> : <Copy className="h-3 w-3" />}
                            </Button>
                          </div>

                          <div className="flex justify-between items-center text-[10px] text-zinc-500 border-b border-zinc-900 pb-2">
                            <div>
                              Voice: <span className="text-zinc-300 font-medium">{item.voiceName}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              Seed: <span className="text-zinc-300 font-mono font-medium">{item.seed ?? 'N/A'}</span>
                              {item.seed !== null && item.seed !== undefined && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-4 w-4 text-zinc-500 hover:text-purple-300 p-0"
                                  title="Lock & use this seed"
                                  onClick={() => {
                                    setSeed(item.seed.toString());
                                    setIsSeedLocked(true);
                                    toast.success(`Seed ${item.seed} loaded & locked!`);
                                  }}
                                >
                                  <Lock className="h-2.5 w-2.5" />
                                </Button>
                              )}
                            </div>
                            <div>
                              Size: <span className="text-zinc-300 font-medium">{(item.sizeBytes / 1024).toFixed(1)} KB</span>
                            </div>
                          </div>

                          {/* Playback or delete feedback */}
                          {item.type==='sts-batch'?<p className="text-sm text-amber-400">Legacy batch · {item.batchItems?.length} filenames. The previous version saved temporary links only. Check your downloaded ZIP.</p>:
                            <LocalPlayer item={item} onPlay={handleGlobalAudioPlay}/>}

                        </CardContent>

                        <div className="flex justify-between items-center p-3 border-t border-zinc-900 bg-zinc-950/80 rounded-b-lg">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => replicateSettings(item)}
                            className="text-[10px] h-7 px-2 hover:bg-zinc-800 text-purple-400 hover:text-purple-300 font-semibold"
                          >
                            <RefreshCw className="h-3 w-3 mr-1" /> Replicate Settings
                          </Button>

                          {item.type!=='sts-batch' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => downloadTake(item)}
                              className="text-[10px] h-7 px-2 hover:bg-zinc-800 text-zinc-300 hover:text-white"
                            >
                              <Download className="h-3 w-3 mr-1" /> Download
                            </Button>
                          )}
                        </div>
                      </Card>
                    );
                  } else {
                    // Render Take Group Stack Card
                    const selectedKeepId = bestTakes[group.groupId] || group.items[0].id;
                    return (
                      <Card key={group.id} className="border-purple-900/30 bg-zinc-950/40 relative flex flex-col justify-between group/card hover:border-purple-900/50 hover:shadow-xl hover:shadow-purple-950/10 transition-all duration-300 md:col-span-2">
                        <CardHeader className="py-3 flex flex-row items-center justify-between border-b border-zinc-900 space-y-0">
                          <div className="flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full bg-purple-500 animate-pulse" />
                            <span className="text-xs font-bold text-zinc-300">
                              🎬 Multiple Takes Group ({group.items.length} takes)
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleClearRejects(group)}
                              className="h-6 px-2 text-[10px] border-zinc-800 hover:bg-zinc-900 hover:text-green-400 bg-zinc-900/40"
                              title="Keep only selected best take and delete others"
                            >
                              ⭐ Keep Best Take Only
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleDeleteHistoryGroup(group)}
                              className="h-6 w-6 text-zinc-500 hover:text-red-400"
                              title="Delete all takes in group"
                            >
                              <Trash className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </CardHeader>

                        <CardContent className="py-4 space-y-4">
                          <div className="text-xs text-zinc-300 leading-relaxed bg-zinc-900/30 border border-zinc-900 p-2.5 rounded relative pr-8">
                            <div>{group.text}</div>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => handleCopyText(group.id, group.text)}
                              className="h-6 w-6 text-zinc-500 hover:text-white hover:bg-zinc-800 transition-all absolute right-1 top-1 opacity-40 hover:opacity-100"
                              title="Copy text"
                            >
                              {copiedId === group.id ? <Check className="h-3 w-3 text-green-400" /> : <Copy className="h-3 w-3" />}
                            </Button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            {group.items.map((take: HistoryItem) => {
                              const isSelected = selectedKeepId === take.id;
                              return (
                                <div
                                  key={take.id}
                                  className={`p-3 rounded-lg border transition-all duration-200 ${isSelected ? 'border-purple-800 bg-purple-950/10' : 'border-zinc-900 bg-zinc-950/60'}`}
                                >
                                  <div className="flex justify-between items-center mb-2">
                                    <div className="flex items-center gap-2">
                                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${isSelected ? 'bg-purple-900 text-purple-200' : 'bg-zinc-900 text-zinc-400'}`}>
                                        Take {take.takeNumber}
                                      </span>
                                      <span className="text-[10px] text-zinc-500 font-mono">Seed: {take.seed}</span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => handleSelectBestTake(group.groupId, take.id)}
                                        className={`h-5 px-1.5 text-[9px] font-medium rounded ${isSelected ? 'text-green-400 hover:text-green-300 bg-green-950/20' : 'text-zinc-500 hover:text-zinc-300 hover:bg-zinc-900'}`}
                                      >
                                        {isSelected ? '⭐ Best Selected' : 'Mark Best'}
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => toggleStarredTake(take.id)}
                                        className={`h-5 w-5 transition-colors rounded ${
                                          starredTakeIds.includes(take.id)
                                            ? 'text-yellow-400 hover:text-yellow-300'
                                            : 'text-zinc-500 hover:text-yellow-400 hover:bg-zinc-900/60'
                                        }`}
                                        title={starredTakeIds.includes(take.id) ? "Unstar take" : "Star take"}
                                      >
                                        <Star className={`h-3 w-3 ${starredTakeIds.includes(take.id) ? 'fill-yellow-400' : ''}`} />
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => handleDeleteHistoryItem(take.id)}
                                        className="h-5 w-5 text-zinc-500 hover:text-red-400"
                                        title="Delete this take only"
                                      >
                                        <Trash className="h-3 w-3" />
                                      </Button>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-3">
                                    <LocalPlayer item={take} onPlay={handleGlobalAudioPlay}/>
                                  </div>

                                  <div className="flex justify-between items-center text-[9px] text-zinc-600 mt-2 pt-1.5 border-t border-zinc-900/60">
                                    <div>Latency: {take.processingTimeMs}ms</div>
                                    <div>Cost: {take.characterCost} chars</div>
                                    <div className="flex gap-2">
                                      <button onClick={() => replicateSettings(take)} className="text-purple-400 hover:text-purple-300 font-semibold">Replicate</button>
                                      <button onClick={() => downloadTake(take)} className="text-zinc-400 hover:text-white font-semibold">Download</button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </CardContent>
                      </Card>
                    );
                  }
                })}
              </div>
            )}            {historyGroups.length>historyLimit&&<Button variant="outline" onClick={()=>setHistoryLimit(n=>n+24)}>Show more</Button>}
          </div>
        )}

      </div>

      {/* Create Project Modal Overlay */}
      {isCreateProjOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <Card className="w-full max-w-md border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl animate-in fade-in zoom-in duration-200">
            <CardHeader className="flex flex-row items-center justify-between pb-2 border-b border-zinc-900">
              <CardTitle className="text-sm font-semibold flex items-center gap-1.5">
                <FolderOpen className="h-4 w-4 text-purple-400" />
                Create New Project
              </CardTitle>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setIsCreateProjOpen(false)}
                className="h-6 w-6 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="space-y-1.5">
                <Label htmlFor="proj-name" className="text-xs text-zinc-400">Project Name *</Label>
                <Input
                  id="proj-name"
                  placeholder="e.g. Audiobook Vol. 1"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  className="bg-zinc-900 border-zinc-800 text-xs h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="proj-desc" className="text-xs text-zinc-400">Description (Optional)</Label>
                <Input
                  id="proj-desc"
                  placeholder="e.g. Chapter 1 narration with standard narrator voice"
                  value={newProjDesc}
                  onChange={(e) => setNewProjDesc(e.target.value)}
                  className="bg-zinc-900 border-zinc-800 text-xs h-9"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-zinc-900">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsCreateProjOpen(false)}
                  className="text-xs border-zinc-800 text-zinc-400 hover:text-white"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    if (!newProjName.trim()) {
                      toast.error('Please enter a project name');
                      return;
                    }
                    handleCreateProject(newProjName, newProjDesc);
                    setIsCreateProjOpen(false);
                  }}
                  className="bg-purple-600 hover:bg-purple-700 text-white text-xs font-semibold"
                >
                  Create Project
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 401 Auth Error Modal Overlay */}
      {showAuthModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-md p-4">
          <Card className="w-full max-w-md border-red-900/50 bg-zinc-950 text-zinc-100 shadow-2xl animate-in fade-in zoom-in duration-200">
            <CardHeader className="pb-3 border-b border-zinc-900">
              <CardTitle className="text-sm font-semibold flex items-center gap-1.5 text-red-400">
                <AlertCircle className="h-4 w-4" />
                Key rejected by ElevenLabs
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-4">
              <div className="text-xs text-zinc-300 leading-relaxed">
                Check your key. Only enter it if you trust this server. It sends requests to ElevenLabs.
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-auth-key">New API key</Label>
                <Input
                  id="new-auth-key"
                  type="password" autoComplete="off"
                  placeholder="sk_..."
                  value={authModalKey}
                  onChange={(e) => setAuthModalKey(e.target.value)}
                  className="bg-zinc-900 border-zinc-800 text-xs h-9 font-mono focus-visible:ring-red-900/50"
                />
              </div>
              <div className="flex justify-end pt-2">
                <Button variant="outline" onClick={()=>{setShowAuthModal(false);setAuthModalKey("")}}>Cancel</Button>
                <Button
                  size="sm"
                  disabled={isSavingKey || !authModalKey.trim()}
                  onClick={async () => {
                    setIsSavingKey(true);
                    if(!(await setKey(authModalKey.trim()))){setAuthModalKey("");setIsSavingKey(false);return}
                    setIsSavingKey(false);
                    setShowAuthModal(false);
                    setAuthModalKey('');
                    toast.success('Key updated! Try generating again.');
                  }}
                  className="bg-red-900 hover:bg-red-800 text-white text-xs font-semibold px-6"
                >
                  {isSavingKey ? <Loader2 className="h-3 w-3 mr-2 animate-spin" /> : null}
                  Save key
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

    </div>
  );
}
