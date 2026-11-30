import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, appendFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
async function list(directory){
  const files=[];
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const path=directory+"/"+entry.name;
    if(entry.isDirectory())files.push(...await list(path));else if(/\.(?:js|cjs)$/.test(entry.name))files.push(path);
  }
  return files;
}
const pkg=JSON.parse(await readFile("package.json","utf8"));
const destination=".tmp/releases";
await mkdir(destination,{recursive:true});
const packedResult=JSON.parse(execFileSync(process.execPath,[process.env.npm_execpath,"pack","--json","--ignore-scripts","--pack-destination",destination],{encoding:"utf8"}));
const packed=Array.isArray(packedResult)?packedResult[0]:packedResult[pkg.name];
const expected=["package.json","README.md","LICENSE",".env.example",...await list("bin"),...await list("src")].sort();
const actual=packed.files.map(({path})=>path).sort();
if(JSON.stringify(expected)!==JSON.stringify(actual))throw new Error("Unexpected archive files.");
const archive=join(destination,packed.filename);
const integrity="sha512-"+createHash("sha512").update(await readFile(archive)).digest("base64");
if(integrity!==packed.integrity)throw new Error("Archive integrity mismatch.");
if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,`archive=${archive}\n`);
console.log(JSON.stringify({archive,integrity,files:actual},null,2));
