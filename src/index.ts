#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API_KEY = process.env.USDA_API_KEY || "DEMO_KEY";
const server = new McpServer({ name: "mcp-usda", version: "1.0.0" });

async function usda(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`USDA API ${res.status}: ${await res.text()}`);
  return res.json();
}

server.tool("food_search", "Search USDA FoodData Central for nutrition information", {
  query: z.string().describe("Food search term"),
  data_type: z.enum(["Foundation", "SR Legacy", "Survey (FNDDS)", "Branded"]).optional(),
  page_size: z.number().default(10),
  page: z.number().default(1),
}, async ({ query, data_type, page_size, page }) => {
  const params: any = { query, pageSize: page_size, pageNumber: page, api_key: API_KEY };
  if (data_type) params.dataType = [data_type];
  const data = await usda(`https://api.nal.usda.gov/fdc/v1/foods/search?${new URLSearchParams({
    query, pageSize: String(page_size), pageNumber: String(page), api_key: API_KEY,
    ...(data_type ? { dataType: data_type } : {}),
  })}`);
  const foods = (data.foods || []).map((f: any) => ({
    fdcId: f.fdcId, description: f.description, dataType: f.dataType,
    brandOwner: f.brandOwner, score: f.score,
    nutrients: f.foodNutrients?.slice(0, 10).map((n: any) => ({
      name: n.nutrientName, value: n.value, unit: n.unitName,
    })),
  }));
  return { content: [{ type: "text", text: JSON.stringify({ totalHits: data.totalHits, foods }, null, 2) }] };
});

server.tool("food_detail", "Get detailed nutrition data for a specific food item", {
  fdc_id: z.number().describe("FoodData Central ID"),
}, async ({ fdc_id }) => {
  const data = await usda(`https://api.nal.usda.gov/fdc/v1/food/${fdc_id}?api_key=${API_KEY}`);
  return { content: [{ type: "text", text: JSON.stringify({
    description: data.description, dataType: data.dataType,
    nutrients: data.foodNutrients?.map((n: any) => ({
      name: n.nutrient?.name, value: n.amount, unit: n.nutrient?.unitName,
    })),
  }, null, 2) }] };
});

server.tool("crop_prices", "Get USDA crop prices from NASS QuickStats", {
  commodity: z.string().describe("Commodity name (e.g., CORN, WHEAT, SOYBEANS)"),
  state: z.string().optional().describe("Two-letter state code or US for national"),
  year: z.string().optional(),
  stat_category: z.string().default("PRICE RECEIVED").describe("Statistical category"),
}, async ({ commodity, state, year, stat_category }) => {
  const key = process.env.NASS_API_KEY;
  if (!key) throw new Error("NASS_API_KEY required for USDA QuickStats");
  const params = new URLSearchParams({
    key, commodity_desc: commodity.toUpperCase(), statisticcat_desc: stat_category,
    format: "JSON",
  });
  if (state) params.set("state_alpha", state);
  if (year) params.set("year", year);
  const data = await usda(`https://quickstats.nass.usda.gov/api/api_GET/?${params}`);
  return { content: [{ type: "text", text: JSON.stringify(data.data?.slice(0, 20), null, 2) }] };
});

server.tool("food_recalls", "Search USDA FSIS food safety recalls", {
  query: z.string().optional().describe("Search term"),
  year: z.string().optional(),
}, async ({ query, year }) => {
  let url = "https://www.fsis.usda.gov/sites/default/files/media_file/fsis-recalls-open.json";
  const data = await usda(url);
  let results = Array.isArray(data) ? data : data.data || [];
  if (query) {
    const q = query.toLowerCase();
    results = results.filter((r: any) => JSON.stringify(r).toLowerCase().includes(q));
  }
  if (year) results = results.filter((r: any) => r.recall_date?.startsWith(year));
  return { content: [{ type: "text", text: JSON.stringify(results.slice(0, 10), null, 2) }] };
});

server.tool("organic_integrity", "Search USDA Organic Integrity Database", {
  operation: z.string().optional().describe("Operation/company name"),
  state: z.string().optional().describe("Two-letter state code"),
  scope: z.enum(["Crops", "Livestock", "Handling", "Wild Crops"]).optional(),
  limit: z.number().default(10),
}, async ({ operation, state, scope, limit }) => {
  const params = new URLSearchParams();
  if (operation) params.set("q", operation);
  if (state) params.set("st", state);
  if (scope) params.set("sc", scope);
  params.set("p_size", String(limit));
  const data = await usda(`https://organic.ams.usda.gov/integrity/Api/Search?${params}`);
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
});

const transport = new StdioServerTransport();
await server.connect(transport);
