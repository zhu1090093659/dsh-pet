
import { safeManifestPath } from './manifest-v2.ts'

export function collectModel3References(model3: unknown): { references: string[]; errors: string[] } {
  const errors: string[] = []
  if (typeof model3 !== 'object' || model3 === null) {
    return { references: [], errors: ['model3.json is not an object'] }
  }
  const fileReferences = (model3 as Record<string, unknown>).FileReferences
  if (typeof fileReferences !== 'object' || fileReferences === null || Array.isArray(fileReferences)) {
    return { references: [], errors: ['model3.json has no FileReferences'] }
  }
  const refs = fileReferences as Record<string, unknown>
  const collected = new Set<string>()
  const push = (raw: unknown, field: string): void => {
    const safe = safeManifestPath(raw)
    if (safe === undefined) {
      errors.push(field + ' is not a safe relative path: ' + JSON.stringify(String(raw)))
      return
    }
    collected.add(safe)
  }
  if (refs.Moc !== undefined) push(refs.Moc, 'FileReferences.Moc')
  if (Array.isArray(refs.Textures)) {
    refs.Textures.forEach((texture, index) => push(texture, 'FileReferences.Textures[' + index + ']'))
  } else if (refs.Textures !== undefined) {
    errors.push('FileReferences.Textures is not an array')
  }
  for (const scalar of ['Physics', 'Pose', 'DisplayInfo', 'UserData'] as const) {
    if (refs[scalar] !== undefined) push(refs[scalar], 'FileReferences.' + scalar)
  }
  if (Array.isArray(refs.Expressions)) {
    refs.Expressions.forEach((expression, index) => {
      const file = typeof expression === 'object' && expression !== null
        ? (expression as Record<string, unknown>).File
        : undefined
      if (file !== undefined) push(file, 'FileReferences.Expressions[' + index + '].File')
    })
  }
  if (Array.isArray(refs.Motions)) {
    errors.push('FileReferences.Motions is not an object')
  } else if (typeof refs.Motions === 'object' && refs.Motions !== null) {
    for (const [group, motions] of Object.entries(refs.Motions as Record<string, unknown>)) {
      if (!Array.isArray(motions)) {
        errors.push('FileReferences.Motions.' + group + ' is not an array')
        continue
      }
      motions.forEach((motion, index) => {
        const file = typeof motion === 'object' && motion !== null
          ? (motion as Record<string, unknown>).File
          : undefined
        if (file !== undefined) push(file, 'FileReferences.Motions.' + group + '[' + index + '].File')
      })
    }
  }
  return { references: [...collected].sort(), errors }
}

export function model3MotionGroups(model3: unknown): string[] {
  if (typeof model3 !== 'object' || model3 === null) return []
  const fileReferences = (model3 as Record<string, unknown>).FileReferences
  if (typeof fileReferences !== 'object' || fileReferences === null || Array.isArray(fileReferences)) return []
  const motions = (fileReferences as Record<string, unknown>).Motions
  if (Array.isArray(motions) || typeof motions !== 'object' || motions === null) return []
  return Object.keys(motions as Record<string, unknown>).sort()
}

export function model3HitAreas(model3: unknown): string[] {
  if (typeof model3 !== 'object' || model3 === null) return []
  const hitAreas = (model3 as Record<string, unknown>).HitAreas
  if (!Array.isArray(hitAreas)) return []
  return hitAreas
    .map(area => typeof area === 'object' && area !== null ? (area as Record<string, unknown>).Name : undefined)
    .filter((name): name is string => typeof name === 'string')
    .sort()
}
