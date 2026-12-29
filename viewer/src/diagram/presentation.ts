import {displayText} from './geometry';
import type {DiagramNodeDto,DiagramContainerDto,DiagramEdgeDto,DiagramEdgeEndDto} from './types';
// SVG text uses explicit baselines. Keep the advances in sync with diagram.css.
export const titleStep = 21, metaStep = 19, codeStep = 20;
export const headerSize = (titles: number, stereotypes: number) =>
 titles * titleStep + stereotypes * metaStep + 12;
export const edgeWidth = (text: string) => Array.from(text).length * 8 + 8;

export function diagramFonts(element: HTMLElement) {
 const style = getComputedStyle(element);
 const ui = style.getPropertyValue('--gbm-font-ui').trim() || 'system-ui, sans-serif';
 const mono = style.getPropertyValue('--mono').trim() || 'monospace';
 return { title: '600 15px ' + ui, meta: '13px ' + ui, code: '13px ' + mono };
}

export interface PresentationLine {id:string;text:string;y:number;kind:string;detailStart:number;}
/** Text is data throughout; wrapping never interprets an INTERLIS name. */
export function wrap(text:string,width=68):string[] {
 const lines:string[]=[];for(const line of displayText(text).split(/\r?\n/)){const characters=Array.from(line);if(!characters.length)lines.push('');while(characters.length)lines.push(characters.splice(0,width).join(''));}return lines;
}
export function presentation(node:DiagramNodeDto|DiagramContainerDto,settings:{attributeMode:string;showLocalEnumerationValues:boolean}, fonts: ReturnType<typeof diagramFonts>) {
 const lines:PresentationLine[]=[],titleLines=wrap(node.label),stereotypes:string[]=[];
 const enumeration='declaredTypeKind' in node&&node.kind==='DOMAIN'&&node.declaredTypeKind==='ENUMERATION';
 if('compartments' in node&&node.kind!=='CLASS')stereotypes.push(enumeration?'enumeration':node.kind.toLowerCase());
 if('modifiers' in node&&node.modifiers?.includes('ABSTRACT'))stereotypes.push('abstract');
 const headerHeight = headerSize(titleLines.length, stereotypes.length);
 let y = headerHeight + 8;
 if('compartments' in node)for(const compartment of node.compartments){
  if((settings?.attributeMode==='NONE'&&['ATTRIBUTES','ROLES'].includes(compartment.kind))||(compartment.kind==='ENUM_VALUES'&&node.kind!=='DOMAIN'&&settings?.showLocalEnumerationValues===false))continue;
  if(!compartment.members.length||(enumeration&&compartment.kind==='DETAILS'))continue;
  y+=10;
  for(const member of compartment.members){
   if(member.inherited&&settings?.attributeMode==='OWN')continue;
   const name=member.label+(member.overridden?' (EXTENDED)':'');
   const text=name+(member.typeLabel?' : '+member.typeLabel:'')+(member.cardinality?' '+member.cardinality:'')+(member.inherited?' [inherited]':'');
   // Track the semantic boundary through wrapping, including supplementary characters.
   let remaining=displayText(name).replace(/[\r\n]/g,'').length;
   for(const textLine of wrap(text)){
    const detailStart=Math.min(remaining,textLine.length);
    lines.push({id:member.id,text:textLine,y,kind:compartment.kind,detailStart});
    remaining-=detailStart;
    y+=codeStep;
   }
  }
 }
 const canvas = document.createElement('canvas').getContext('2d');
 let width = 220;
 function measure(font: string, values: string[]) {
  if (canvas) canvas.font = font;
  for (const value of values) {
   const measured = canvas ? canvas.measureText(value).width : Array.from(value).length * 15;
   width = Math.max(width, Math.ceil(measured) + 28);
  }
 }
 const italic = 'modifiers' in node && node.modifiers?.includes('ABSTRACT');
 measure((italic ? 'italic ' : '') + fonts.title, titleLines);
 measure(fonts.meta, stereotypes.map(value => '«' + value + '»'));
 measure(fonts.code, lines.map(line => line.text));
 const warning = 'status' in node && node.status !== 'RESOLVED';
 if (warning) measure('bold ' + fonts.meta, [node.status]);
 return {lines,titleLines,stereotypes,width,headerHeight,height:Math.max(64, y + (warning ? metaStep : 0))};
}
function endLabel(end:DiagramEdgeEndDto,showCardinality:boolean):string {
 const c=showCardinality?end.cardinality:null;
 const maximum=c?.maximum.kind==='unbounded'?'*':c?.maximum.value;
 const cardinality=c?(c.minimum===maximum?maximum:c.minimum+'..'+maximum):null;
 return displayText([end.roleName,cardinality].filter(Boolean).join(' '));
}

export interface EdgeLabels {
 readonly association:string;
 readonly source:string;
 readonly target:string;
}

export function edgeLabels(edge:DiagramEdgeDto,settings:{showAssociationNames:boolean;showRoleCardinalities:boolean},showRoles:boolean):EdgeLabels {
 const {label,kind,sourceEnd,targetEnd}=edge;
 const showName=settings.showAssociationNames&&(kind!=='ASSOCIATION_ROLE'||showRoles)
   &&label!==sourceEnd.roleName&&label!==targetEnd.roleName;
 return {
  association:showName?displayText(label):'',
  source:endLabel(sourceEnd,settings.showRoleCardinalities),
  target:endLabel(targetEnd,settings.showRoleCardinalities)
 };
}
