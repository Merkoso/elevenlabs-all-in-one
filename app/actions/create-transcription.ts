"use server";

import type { BodySpeechToTextV1SpeechToTextPost } from "@elevenlabs/elevenlabs-js/api";

import { getElevenLabsClient, handleError } from "@/app/actions/utils";
import { isMediaUpload } from "@/lib/upload";
import { Err, Ok, Result } from "@/types";

export async function createTranscription(
  request: BodySpeechToTextV1SpeechToTextPost
): Promise<Result<{ processingTimeMs: number; [key: string]: unknown }>> {
  // SDK upload types also include host file paths. Only browser media may cross this boundary.
  if (!isMediaUpload(request?.file)) return Err("Select an audio or video upload up to 60 MiB.");
  const startTime = performance.now();
  const clientResult = await getElevenLabsClient();
  if (!clientResult.ok) return Err(clientResult.error);

  try {
    const client = clientResult.value;
    const transcription = await client.speechToText.convert({
      file: request.file,
      modelId: request.modelId,
      languageCode: request.languageCode,
      tagAudioEvents: request.tagAudioEvents,
      numSpeakers: request.numSpeakers,
      timestampsGranularity: request.timestampsGranularity,
      diarize: request.diarize,
    });

    return Ok({
      ...transcription,
      processingTimeMs: performance.now() - startTime,
    });
  } catch (error) {
    return handleError(error, "audio transcription");
  }
}
