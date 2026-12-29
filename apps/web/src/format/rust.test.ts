import { describe, expect, it } from 'vitest'
import { formatRust } from './rust'

describe('Mise en forme Rust', () => {
  it('conserve la fonction publiée et son appel comme valeur de la cellule', async () => {
    const source = 'pub fn somme(a:i32,b:i32)->i32{a+b}\nlet x=2;somme(x,3)'
    const formatted = await formatRust(source)
    expect(formatted).toBe(
      'pub fn somme(a: i32, b: i32) -> i32 {\n    a + b\n}\nlet x = 2;\nsomme(x, 3)',
    )
    expect(await formatRust(formatted)).toBe(formatted)
  })

  it.each([
    ['1+2', '1 + 2'],
    ['return 2*3', 'return 2 * 3'],
    ['calcul(1,2);', 'calcul(1, 2);'],
    ['fn main(){println!("Salut");}\nmain()', 'fn main() {\n    println!("Salut");\n}\nmain()'],
  ])('préserve la terminaison de %s', async (source, expected) => {
    expect(await formatRust(source)).toBe(expected)
  })

  it.each(['"ligne\n    suite"', 'r#"ligne\n        suite\n    "#'])(
    'ne retire aucun espace dans la chaîne multiligne %s',
    async (literal) => {
      expect(await formatRust(`let s=${literal};s`)).toBe(`let s = ${literal};\ns`)
    },
  )

  it.each(['let s=r#"ligne\n\tsuite"#;s', 'let secret = ', '} fn main() {'])(
    'refuse une transformation incertaine sans dévoiler le code',
    async (source) => {
      await expect(formatRust(source)).rejects.toThrow(
        /^Impossible de formater cette cellule Rust sans risquer de modifier son contenu\.$/,
      )
    },
  )
})
