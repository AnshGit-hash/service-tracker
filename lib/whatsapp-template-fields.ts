// Pure helpers shared by the master admin WhatsApp inbox UI and its send-template
// API: which values a template needs, how they render, and the Cloud API
// `components` array to send. No server imports — this file runs in the browser too.

export interface TemplateDefLike {
    name: string;
    language: string;
    status?: string;
    category?: string;
    parameter_format?: string;
    components: any[];
}

export interface TemplateField {
    /** e.g. "header.1", "body.1", "body.customer_name", "button.0", "header.media" */
    key: string;
    label: string;
    kind: "text" | "media";
    mediaType?: "document" | "image" | "video";
    example?: string;
}

function placeholders(text: string | undefined): string[] {
    const keys: string[] = [];
    for (const m of String(text ?? "").matchAll(/\{\{\s*([\w]+)\s*\}\}/g)) if (!keys.includes(m[1])) keys.push(m[1]);
    // Positional placeholders must be sent in numeric order.
    return keys.every((k) => /^\d+$/.test(k)) ? keys.sort((a, b) => Number(a) - Number(b)) : keys;
}

const part = (def: TemplateDefLike, type: string) => def.components.find((c: any) => String(c.type).toUpperCase() === type);

export function templateFields(def: TemplateDefLike): TemplateField[] {
    const fields: TemplateField[] = [];
    const header = part(def, "HEADER");
    if (header) {
        if (header.format === "TEXT") {
            const examples = header.example?.header_text ?? [];
            placeholders(header.text).forEach((k, i) => fields.push({ key: `header.${k}`, label: `Header {{${k}}}`, kind: "text", example: examples[i] }));
        } else if (["DOCUMENT", "IMAGE", "VIDEO"].includes(header.format)) {
            fields.push({ key: "header.media", label: `Header ${String(header.format).toLowerCase()} link (https://…)`, kind: "media", mediaType: String(header.format).toLowerCase() as any });
        }
    }
    const body = part(def, "BODY");
    if (body) {
        const positional = body.example?.body_text?.[0] ?? [];
        const named = new Map<string, string>((body.example?.body_text_named_params ?? []).map((p: any) => [p.param_name, p.example]));
        placeholders(body.text).forEach((k, i) => fields.push({ key: `body.${k}`, label: `Body {{${k}}}`, kind: "text", example: /^\d+$/.test(k) ? positional[i] : named.get(k) }));
    }
    const buttons = part(def, "BUTTONS")?.buttons ?? [];
    buttons.forEach((b: any, i: number) => {
        if (b.type === "URL" && /\{\{/.test(b.url ?? "")) fields.push({ key: `button.${i}`, label: `Button “${b.text}” link value`, kind: "text", example: b.example?.[0] });
        if (b.type === "COPY_CODE") fields.push({ key: `button.${i}`, label: `Button “${b.text}” code`, kind: "text", example: b.example?.[0] });
    });
    return fields;
}

function fill(text: string, prefix: string, values: Record<string, string>) {
    return text.replace(/\{\{\s*([\w]+)\s*\}\}/g, (m, k) => (values[`${prefix}.${k}`]?.trim() ? values[`${prefix}.${k}`] : m));
}

/** What the recipient will see, for the live preview. */
export function previewTemplate(def: TemplateDefLike, values: Record<string, string>) {
    const header = part(def, "HEADER");
    return {
        header: header?.format === "TEXT" ? fill(header.text ?? "", "header", values) : null,
        headerMedia: header && header.format !== "TEXT" ? String(header.format).toLowerCase() : null,
        body: fill(part(def, "BODY")?.text ?? "", "body", values),
        footer: part(def, "FOOTER")?.text ?? null,
        buttons: (part(def, "BUTTONS")?.buttons ?? []).map((b: any) => String(b.text ?? "")) as string[],
    };
}

export function missingFields(def: TemplateDefLike, values: Record<string, string>): TemplateField[] {
    return templateFields(def).filter((f) => !values[f.key]?.trim());
}

/** Cloud API `template.components` for a send. */
export function buildComponents(def: TemplateDefLike, values: Record<string, string>): any[] {
    const fields = templateFields(def);
    const components: any[] = [];
    const textParam = (f: TemplateField, k: string) =>
        /^\d+$/.test(k) ? { type: "text", text: values[f.key].trim() } : { type: "text", parameter_name: k, text: values[f.key].trim() };

    const headerFields = fields.filter((f) => f.key.startsWith("header."));
    if (headerFields.length) {
        const media = headerFields.find((f) => f.kind === "media");
        if (media) {
            const link = values[media.key].trim();
            const t = media.mediaType!;
            const obj: Record<string, string> = { link };
            if (t === "document") obj.filename = decodeURIComponent(link.split("?")[0].split("/").pop() || "document.pdf");
            components.push({ type: "header", parameters: [{ type: t, [t]: obj }] });
        } else {
            components.push({ type: "header", parameters: headerFields.map((f) => textParam(f, f.key.slice(7))) });
        }
    }
    const bodyFields = fields.filter((f) => f.key.startsWith("body."));
    if (bodyFields.length) components.push({ type: "body", parameters: bodyFields.map((f) => textParam(f, f.key.slice(5))) });

    const buttons = part(def, "BUTTONS")?.buttons ?? [];
    for (const f of fields.filter((f) => f.key.startsWith("button."))) {
        const index = Number(f.key.slice(7));
        const b = buttons[index];
        const v = values[f.key].trim();
        components.push(
            b?.type === "COPY_CODE"
                ? { type: "button", sub_type: "copy_code", index: String(index), parameters: [{ type: "coupon_code", coupon_code: v }] }
                : { type: "button", sub_type: "url", index: String(index), parameters: [{ type: "text", text: v }] }
        );
    }
    return components;
}
