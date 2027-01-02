// The two damage ticks of a unit in the create and edit RMA forms: what is sent to the server and what the operator is shown.
// The pieces are rendered to markup here (no browser).
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DAMAGE_TICKS_HINT, loadedDamageTicks, readDamageTicks } from "@/lib/utils/intake-damage";
import { ServicedProductCard, UnitDamageTicks } from "@/components/modals/serviced-product-card";

const src = (path: string) => readFileSync(path, "utf8");

describe("the ticks sent when a new RMA is saved", () => {
    it("are always true or false", () => {
        expect(readDamageTicks({ waterDamage: true, physicalDamage: false })).toEqual({ waterDamage: true, physicalDamage: false });
        expect(readDamageTicks({ physicalDamage: true })).toEqual({ waterDamage: false, physicalDamage: true });
        expect(readDamageTicks({})).toEqual({ waterDamage: false, physicalDamage: false });
    });

    it("read text the way the rest of the app does, and nothing else as a tick", () => {
        expect(readDamageTicks({ waterDamage: "true", physicalDamage: "false" })).toEqual({ waterDamage: true, physicalDamage: false });
        for (const junk of ["yes", 1, {}, [], null, "TRUE "]) {
            expect(readDamageTicks({ waterDamage: junk }).waterDamage).toBe(junk === "TRUE ");
        }
        for (const notAUnit of [null, undefined, "x", 5]) {
            expect(readDamageTicks(notAUnit)).toEqual({ waterDamage: false, physicalDamage: false });
        }
    });
});

describe("the ticks of a saved unit opened in Edit RMA", () => {
    it("come back as they are stored", () => {
        expect(loadedDamageTicks({ serialNumber: "A1", waterDamage: true, physicalDamage: false })).toEqual({ waterDamage: true, physicalDamage: false });
        expect(loadedDamageTicks({ waterDamage: "true", physicalDamage: "false" })).toEqual({ waterDamage: true, physicalDamage: false });
    });

    it("leave out a tick the server did not send, so saving cannot clear it", () => {
        expect(loadedDamageTicks({ serialNumber: "A1", inWarranty: true })).toEqual({});
        expect(loadedDamageTicks({ waterDamage: true })).toEqual({ waterDamage: true });
        expect(Object.keys(loadedDamageTicks({ physicalDamage: false }))).toEqual(["physicalDamage"]);
        expect(loadedDamageTicks(null)).toEqual({});
    });

    it("an edit that touches nothing sends the unit back with the same ticks", () => {
        // What the edit form does on load (spread the unit, then the ticks) and on save (post the unit as it is).
        const stored = { serialNumber: "A1", problemDescription: "No power", inWarranty: true, serviceCharge: 0, waterDamage: true, physicalDamage: false, status: "in_house_repair" };
        const inForm = { ...stored, ...loadedDamageTicks(stored), previousSerialNumber: stored.serialNumber };
        expect(JSON.parse(JSON.stringify(inForm))).toMatchObject({ waterDamage: true, physicalDamage: false });

        const old = { serialNumber: "B1", problemDescription: "Noise", inWarranty: false, serviceCharge: 300, status: "in_for_service" };
        const oldInForm = JSON.parse(JSON.stringify({ ...old, ...loadedDamageTicks(old), previousSerialNumber: old.serialNumber }));
        expect("waterDamage" in oldInForm).toBe(false);
        expect("physicalDamage" in oldInForm).toBe(false);
    });
});

describe("the two ticks on a unit in the forms", () => {
    const ticks = (unit: Record<string, unknown>) =>
        renderToStaticMarkup(
            createElement(UnitDamageTicks, { idPrefix: "u7", unit, onChange: () => undefined }, createElement("span", { id: "in-warranty-tick" }, "In Warranty")),
        );
    /** The state of the tick box with this id. */
    const ticked = (html: string, id: string) => {
        const box = Array.from(html.matchAll(/<button\b[^>]*>/g)).map((m) => m[0]).find((tag) => tag.includes(`id="${id}"`));
        expect(box, `tick box ${id}`).toBeTruthy();
        expect(box).toContain('role="checkbox"');
        return /aria-checked="true"/.test(box!);
    };

    it("shows Water damage and Physical damage after the In Warranty tick, with the hint under them", () => {
        const html = ticks({});
        // Each label belongs to its own box.
        expect(html).toMatch(/<label\b[^>]*\bfor="u7-water-damage"[^>]*>Water damage<\/label>/);
        expect(html).toMatch(/<label\b[^>]*\bfor="u7-physical-damage"[^>]*>Physical damage<\/label>/);
        expect(html.replace(/<[^>]*>/g, "|")).toMatch(/In Warranty\|.*Water damage\|.*Physical damage\|.*Charges may apply even in warranty\. The slip will say so\./);
        expect(DAMAGE_TICKS_HINT).toBe("Charges may apply even in warranty. The slip will say so.");
    });

    it("nothing is ticked for a new unit", () => {
        const html = ticks({ waterDamage: false, physicalDamage: false });
        expect(ticked(html, "u7-water-damage")).toBe(false);
        expect(ticked(html, "u7-physical-damage")).toBe(false);
        const bare = ticks({});
        expect(ticked(bare, "u7-water-damage")).toBe(false);
        expect(ticked(bare, "u7-physical-damage")).toBe(false);
    });

    it("each box shows its own stored tick", () => {
        const water = ticks({ waterDamage: true, physicalDamage: false });
        expect(ticked(water, "u7-water-damage")).toBe(true);
        expect(ticked(water, "u7-physical-damage")).toBe(false);
        const physical = ticks({ physicalDamage: true });
        expect(ticked(physical, "u7-water-damage")).toBe(false);
        expect(ticked(physical, "u7-physical-damage")).toBe(true);
        expect(ticked(ticks({ waterDamage: "false" }), "u7-water-damage")).toBe(false);
    });
});

describe("a product already in the list (the card before Edit is pressed)", () => {
    const unit = (serialNumber: string, extra: Record<string, unknown> = {}) => ({
        serialNumber, problemDescription: "No power", purchaseDate: "2026-02-05", inWarranty: true, serviceCharge: 0, ...extra,
    });
    const card = (items: Array<ReturnType<typeof unit>>) =>
        renderToStaticMarkup(
            createElement(ServicedProductCard, {
                product: { clientId: "c1", productId: "p1", productName: "Split AC", modelNo: "X1", companyId: "co1", companyName: "Acme", quantity: items.length, items, baseServiceCharge: 500 },
                allCompanies: [{ id: "co1", name: "Acme" }],
                onUpdate: () => undefined,
                onRemove: () => undefined,
            }),
        );
    /** The text of each unit's block, in order. */
    const unitTexts = (html: string) => html.split("SN:").slice(1).map((part) => part.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));

    it("says which damage is marked on each unit, and nothing on a unit without a mark", () => {
        const [water, physical, both, none, old] = unitTexts(
            card([
                unit("A1", { waterDamage: true, physicalDamage: false }),
                unit("A2", { waterDamage: false, physicalDamage: true }),
                unit("A3", { waterDamage: true, physicalDamage: true }),
                unit("A4", { waterDamage: false, physicalDamage: false }),
                unit("A5"),
            ]),
        );
        expect(water).toContain("Water damage marked. Charges may apply.");
        expect(physical).toContain("Physical damage marked. Charges may apply.");
        expect(both).toContain("Water and physical damage marked. Charges may apply.");
        for (const text of [none, old]) {
            expect(text).not.toMatch(/damage/i);
            expect(text).not.toContain("Charges may apply");
        }
    });

    it("a damage mark does not change the unit's charge or warranty line", () => {
        const [marked] = unitTexts(card([unit("A1", { waterDamage: true })]));
        expect(marked).toContain("In Warranty");
        expect(marked).not.toContain("Charge: ");
    });
});

describe("how the forms are wired", () => {
    const productForm = src("components/modals/product-form.tsx");
    const productCard = src("components/modals/serviced-product-card.tsx");
    const createForm = src("components/modals/create-service-request-modal.tsx");
    const editForm = src("components/modals/edit-service-request-modal.tsx");

    it("the add-product form and the card both show the ticks beside In Warranty and store them as true or false", () => {
        for (const [source, warrantyId] of [[productForm, "`warranty-${index}`"], [productCard, "`edit-warranty-${index}`"]] as const) {
            const block = source.slice(source.lastIndexOf("<UnitDamageTicks "), source.lastIndexOf("</UnitDamageTicks>"));
            expect(block).toContain(`<Checkbox id={${warrantyId}}`);
            expect(block).toContain("onChange={(field, value) => handleItemChange(index, field, value)}");
        }
        // A label must tick the box of its own unit: two cards can be open for editing at once.
        expect(productCard).toContain("idPrefix={`edit-${product.clientId}-${index}`}");
    });

    it("every new blank unit starts with both ticks off", () => {
        const blanks = (source: string) => source.match(/inWarranty: true,\s*(serviceCharge: 0,\s*)?waterDamage: false,\s*physicalDamage: false/g) ?? [];
        expect(blanks(productForm)).toHaveLength(3);
        expect(blanks(productCard)).toHaveLength(1);
        expect(productForm.match(/inWarranty: true\b/g)).toHaveLength(3);
        expect(productCard.match(/inWarranty: true\b/g)).toHaveLength(1);
    });

    it("the add-product form does not let a tick change the charge", () => {
        expect(productForm).toContain("serviceCharge: !item.inWarranty ? finalProductData.serviceCharge : 0");
        expect(productForm).not.toMatch(/serviceCharge[^\n]*(waterDamage|physicalDamage)/);
        expect(productCard).not.toMatch(/serviceCharge =[^\n]*(waterDamage|physicalDamage)/);
    });

    it("create posts both ticks as true or false for every unit", () => {
        expect(createForm).toContain("items: rest.items.map(item => ({ ...item, ...readDamageTicks(item), status: 'in_for_service' }))");
    });

    it("edit loads the unit whole and posts it back whole", () => {
        expect(editForm).toMatch(/items: p\.items\.map\(\(item: any\) => \(\{\s*(\/\/[^\n]*\s*)?\.\.\.item,\s*\.\.\.loadedDamageTicks\(item\),/);
        expect(editForm).toMatch(/servicedProducts: servicedProducts\.map\(\(\{ clientId, baseServiceCharge, \.\.\.p \}\) => \(\{\s*\.\.\.p,/);
    });
});
