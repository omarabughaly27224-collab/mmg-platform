import type { BuildingInput, FacadePart, Look } from '@mmg/schema'
/** Same colour for a space in plans and in 3D */
export const SPACE_COLOR = { unit: '#e6cf94', shop: '#a9c9ea', core: '#5c5c5c', corridor: '#ffffff', services: '#cfcfcf', parking: '#dcdcdc', shaft: '#bfe3ef' } as const
export const FACADE_COLOR = { concrete: '#b9b3a8', dark: '#35343a', brick: '#5b4036', wood: '#9a7354', white: '#e9e6e0', glass: '#2c4258', lit: '#f3c587', rail: '#b9cfdb', metal: '#26272b', glow: '#ffc46b', green: '#5f7a35', sign: '#f7dfae' } as const
export const ROOM_COLOR = { living: '#f3dfae', master: '#e6cf94', bed: '#eedcaf', kitchen: '#d5e3c4', bath: '#c3dbe8', entry: '#f2efe8', hall: '#f7f5f0', store: '#d9d5cd', maid: '#e3d9e6', office: '#e6cf94' } as const
/** The plain style has walls of its own */
export const WALL_COLOR = '#efe6d2'
export const lookOf = (b: BuildingInput, part: string): Look | undefined => b.looks?.[b.style ?? 'wesal']?.[part as FacadePart]
