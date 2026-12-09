import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

const MODEL = "gemini-nano-banana-3";

const DEPTH_PROMPT = `Generate a strict 1:1 pixel-aligned metric depth map of the input photograph as a lossless grayscale PNG image.
RULES:
- Maintain EXACT pixel-for-pixel geometric alignment with the input image. Do not crop, zoom, pan, or alter the framing or perspective.
- Encode metric distance from the camera as smooth linear grayscale brightness:
  - Pure white (255, 255, 255) = closest foreground surfaces near the camera.
  - Mid-gray (128, 128, 128) = midground structures, streets, and objects.
  - Pure black (0, 0, 0) = infinite far distance and open sky.
- Preserve sharp depth silhouettes around tree canopies, awnings, stair edges, curbs, columns, and building facades.
- Output ONLY the clean grayscale depth map with zero text, borders, watermarks, or color tint.`;

const NORMALS_PROMPT = `Generate a strict 1:1 pixel-aligned camera-space surface normal map of the input photograph as a lossless RGB PNG image.
RULES:
- Maintain EXACT pixel-for-pixel geometric alignment with the input image. Do not crop, shift, or change perspective.
- Encode camera-space unit surface normals (nx, ny, nz) using this exact channel mapping:
  - Red   R = (1 - nx) / 2 * 255   (right-facing slopes have low R, left-facing slopes have high R)
  - Green G = (1 + ny) / 2 * 255   (upward-facing horizontal ground/roofs/ledges/stair treads have bright G near 240-255; downward undersides have low G near 0-30; vertical walls have G near 128)
  - Blue  B = (1 + nz) / 2 * 255   (surfaces facing straight toward the camera have high B near 245-255)
- Ensure horizontal ground, streets, ledges, awning tops, and stair treads have clearly high Green (ny > 0.7), while vertical walls and stair risers have neutral Green (G ≈ 128) and high Blue (B ≈ 250).
- Preserve subtle slopes, gutters, recessed basins, and steps accurately so shallow-water flow follows true 3D topography.
- Output ONLY the clean RGB normal map with zero text, borders, or overlays.`;

const WEATHER_MATERIAL_PROMPT = `Generate a strict 1:1 pixel-aligned Weather-Physics Material Map of the input photograph as a high-contrast lossless RGB PNG image where the R, G, and B channels independently encode three physical surface properties:

CHANNEL R — PERMEABILITY / DRAINAGE (0 to 255):
- Impermeable rigid surfaces (asphalt, cobblestone, stone stairs, concrete, brick, tiles, metal, glass, painted walls, awning tops): VERY LOW R (< 20, ideally R ≈ 10).
- Semi-permeable organic surfaces (soil, grass, lawns, dirt, mulch, wood, moss, dense foliage): MEDIUM-HIGH R (R ≈ 160-180).
- Storm drains, sewer grates, drainage channels, open water, sinks: MAXIMUM R (R = 255).

CHANNEL G — WIND FLEXIBILITY (0 to 255):
- Rigid immobile structures (buildings, stone walls, concrete, streets, sidewalks, stairs, cars, tree pots, metal poles): ZERO G (G = 0).
- Flexible wind-swaying elements (tree leaves, branches, pine boughs, bushes, tall grass, hanging fabric banners, flags, awning valances): VERY HIGH G (G > 200, ideally G ≈ 225-245), tapering slightly lower near rigid tree trunks.

CHANNEL B — OPEN-SKY EXPOSURE (0 to 255):
- Surfaces directly exposed to vertical rainfall and snowfall from the open sky above: MAXIMUM B (B = 255).
- Sheltered surfaces blocked from overhead rain/snow (patios, sidewalks, tables, or walls directly beneath awnings, overhanging roofs, covered walkways, bridges, deep alcoves, dense canopies, or indoors): VERY LOW B (B < 30, ideally B = 0).

CRITICAL SEPARATION RULES:
- Maintain EXACT 1:1 pixel alignment with the input photograph.
- Make channel boundaries razor-sharp and high-contrast so impermeable surfaces (R < 20), swaying foliage (G > 200), and sheltered undersides (B < 30) separate cleanly without muddy mid-values.
- Do not output a natural photo. Output ONLY the raw encoded RGB physical data map with zero text or borders.`;

interface PerceiveBody {
  imageBase64?: string;
  mimeType?: string;
  apiKey?: string;
}

function stripDataUrlPrefix(base64OrDataUrl: string): {
  rawBase64: string;
  detectedMime?: string;
} {
  const match = base64OrDataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) {
    return {
      detectedMime: match[1],
      rawBase64: match[2].trim(),
    };
  }
  return { rawBase64: base64OrDataUrl.trim() };
}

function extractImageFromInteraction(interaction: unknown): string {
  const obj = interaction as {
    output_image?: { data?: string; mime_type?: string };
    steps?: Array<{
      content?: Array<{ type?: string; data?: string; mime_type?: string }>;
    }>;
    outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
  };

  if (obj?.output_image?.data) {
    const mime = obj.output_image.mime_type || "image/png";
    return `data:${mime};base64,${obj.output_image.data}`;
  }

  if (Array.isArray(obj?.outputs)) {
    for (const item of obj.outputs) {
      if (item?.type === "image" && item.data) {
        const mime = item.mime_type || "image/png";
        return `data:${mime};base64,${item.data}`;
      }
    }
  }

  if (Array.isArray(obj?.steps)) {
    for (let s = obj.steps.length - 1; s >= 0; s--) {
      const contents = obj.steps[s]?.content;
      if (!Array.isArray(contents)) continue;
      for (const item of contents) {
        if (item?.type === "image" && item.data) {
          const mime = item.mime_type || "image/png";
          return `data:${mime};base64,${item.data}`;
        }
      }
    }
  }

  throw new Error("Nano Banana 3 interaction did not return an inline PNG image.");
}

async function runPerceptionPass(
  ai: GoogleGenAI,
  rawBase64: string,
  mimeType: string,
  prompt: string,
  passName: string
): Promise<string> {
  const interaction = await ai.interactions.create({
    model: MODEL,
    input: [
      {
        type: "image",
        data: rawBase64,
        mime_type: mimeType,
      },
      {
        type: "text",
        text: prompt,
      },
    ],
    response_format: {
      type: "image",
      image_size: "1K",
      mime_type: "image/png",
    },
    generation_config: {
      thinking_level: "high",
    },
  });

  try {
    return extractImageFromInteraction(interaction);
  } catch (err) {
    throw new Error(
      `Failed to decode ${passName} map: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as PerceiveBody;
    if (!body?.imageBase64) {
      return NextResponse.json(
        { error: "Missing required field: imageBase64" },
        { status: 400 }
      );
    }

    const apiKey = (body.apiKey?.trim() || process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "No Gemini API key configured. Provide apiKey in the UI or set GEMINI_API_KEY in .env.local.",
        },
        { status: 401 }
      );
    }

    const { rawBase64, detectedMime } = stripDataUrlPrefix(body.imageBase64);
    const mimeType = body.mimeType || detectedMime || "image/png";

    const ai = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
    });

    const [depthPng, normalsPng, weatherPng] = await Promise.all([
      runPerceptionPass(ai, rawBase64, mimeType, DEPTH_PROMPT, "depth"),
      runPerceptionPass(ai, rawBase64, mimeType, NORMALS_PROMPT, "normals"),
      runPerceptionPass(ai, rawBase64, mimeType, WEATHER_MATERIAL_PROMPT, "weather"),
    ]);

    return NextResponse.json({
      depthPng,
      normalsPng,
      weatherPng,
      model: MODEL,
    });
  } catch (error: unknown) {
    console.error("[/api/perceive] error:", error);
    const message =
      error instanceof Error ? error.message : "Failed to perceive weather maps.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
