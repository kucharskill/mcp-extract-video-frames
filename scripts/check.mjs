import { readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
async function scripts(directory){
  const files=[];
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const path=directory+"/"+entry.name;
    if(entry.isDirectory())files.push(...await scripts(path));
    else if(/\.(?:mjs|cjs|js)$/.test(entry.name))files.push(path);
  }
  return files;
}
for(const directory of ["bin","src","scripts"])for(const file of await scripts(directory))execFileSync(process.execPath,["--check",file],{stdio:"inherit"});
execFileSync(process.execPath,["--test",...(await scripts("tests"))],{stdio:"inherit"});
