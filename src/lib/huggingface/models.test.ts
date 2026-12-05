import { describe, expect, it } from "vitest";
import { detectFamily, detectRuntime, displayTags, isSystemOne, parseRepoId } from "./models";
import { layaCheckpointName, layaExtraModelsEntry } from "@/lib/decision-models/catalog";

describe("isSystemOne", () => {
  it("accepts repos tagged system-one, in any case", () => {
    expect(isSystemOne({ tags: ["transformers", "laya", "system-one"] })).toBe(true);
    expect(isSystemOne({ tags: ["System-One"] })).toBe(true);
  });

  it("refuses everything else, including look-alike names and tags", () => {
    expect(isSystemOne({ tags: ["transformers", "text-classification"] })).toBe(false);
    expect(isSystemOne({ tags: ["decision-model", "typesafe", "jev"] })).toBe(false);
    expect(isSystemOne({ tags: ["systemone"] })).toBe(false);
    expect(isSystemOne({})).toBe(false);
  });
});

describe("detectFamily / detectRuntime", () => {
  it("routes Laya checkpoints to laya-serve", () => {
    const laya = { tags: ["laya", "safetensors", "system-one"], library_name: "transformers" };
    expect(detectFamily(laya)).toBe("laya");
    expect(detectRuntime(laya)).toBe("laya");
    const files = [{ rfilename: "model.safetensors" }, { rfilename: "rl_agent_config.json" }];
    expect(detectRuntime({ tags: ["system-one"], library_name: "laya", siblings: files })).toBe("laya");
  });

  it("keeps ONNX and GGUF conversions of Laya off laya-serve", () => {
    const onnx = { tags: ["onnx", "laya", "system-one"], siblings: [{ rfilename: "model.onnx" }, { rfilename: "rl_agent_config.json" }] };
    expect(detectRuntime(onnx)).toBe("endpoint");
    const gguf = { tags: ["gguf", "laya", "system-one"], siblings: [{ rfilename: "laya-Q8_0.gguf" }, { rfilename: "laya-head.safetensors" }, { rfilename: "rl_agent_config.json" }] };
    expect(detectRuntime(gguf)).toBe("endpoint");
    expect(detectRuntime({ tags: ["gguf", "laya", "system-one"] })).toBe("endpoint");
    const pytorch = { tags: ["laya", "system-one"], siblings: [{ rfilename: "model.safetensors" }, { rfilename: "rl_agent_config.json" }] };
    expect(detectRuntime(pytorch)).toBe("laya");
  });

  it("gives every other family its own endpoint", () => {
    const drex = { tags: ["decision-model", "system-one", "kev", "drex"] };
    expect(detectFamily(drex)).toBe("kev");
    expect(detectRuntime(drex)).toBe("endpoint");
    expect(detectFamily({ tags: ["system-one"] })).toBeNull();
    expect(detectRuntime({ tags: ["system-one"] })).toBe("endpoint");
  });
});

describe("parseRepoId", () => {
  it("accepts ids and pasted Hub URLs", () => {
    expect(parseRepoId(" 2nugu/laya-ko ")).toBe("2nugu/laya-ko");
    expect(parseRepoId("https://huggingface.co/convaiinnovations/laya-multilingual")).toBe("convaiinnovations/laya-multilingual");
    expect(parseRepoId("https://huggingface.co/convaiinnovations/laya/tree/main")).toBe("convaiinnovations/laya");
  });

  it("rejects anything that isn't owner/name", () => {
    expect(() => parseRepoId("laya")).toThrow();
    expect(() => parseRepoId("a/b/c")).toThrow();
    expect(() => parseRepoId("../etc/passwd")).toThrow();
    expect(() => parseRepoId("owner/..")).toThrow();
  });
});

describe("displayTags", () => {
  it("drops bookkeeping tags and the shared system-one tag", () => {
    expect(displayTags(["license:apache-2.0", "system-one", "safetensors", "laya", "routing"])).toEqual(["laya", "routing"]);
  });
});

describe("layaCheckpointName", () => {
  it("maps a repo id onto a name laya-serve accepts in LAYA_EXTRA_MODELS", () => {
    expect(layaCheckpointName("TextCortex/laya-cybersec")).toBe("textcortex--laya-cybersec");
    expect(layaCheckpointName("michaelfeil/laya-typed-decisions")).toBe("michaelfeil--laya-typed-decisions");
    expect(layaCheckpointName("_Org/Laya.v2+ko")).toBe("org--laya.v2-ko");
    for (const id of ["TextCortex/laya-cybersec", "_Org/Laya.v2+ko", "a/b"]) {
      expect(layaCheckpointName(id)).toMatch(/^[a-z0-9][a-z0-9._-]*$/);
    }
  });

  it("builds the entry the UI tells the operator to add", () => {
    expect(layaExtraModelsEntry("TextCortex/laya-cybersec")).toBe('"textcortex--laya-cybersec": "TextCortex/laya-cybersec"');
  });
});
