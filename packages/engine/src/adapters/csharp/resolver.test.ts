import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { CSharpResolver, parseCsprojProjectReferences } from './resolver.js'

test('parseCsprojProjectReferences reads Include values with either quote style', () => {
  const xml = `<Project><ItemGroup>
  <ProjectReference Include="..\\Lib\\Lib.csproj" />
  <ProjectReference Include='../Other/Other.csproj'><Private>true</Private></ProjectReference>
  <PackageReference Include="Newtonsoft.Json" Version="13.0.1" />
</ItemGroup></Project>`
  assert.deepEqual(parseCsprojProjectReferences(xml), ['..\\Lib\\Lib.csproj', '../Other/Other.csproj'])
})

describe('CSharpResolver', () => {
  const resolver = CSharpResolver.create({
    namespaces: new Map([
      ['App/Program.cs', ['Mini.App']],
      ['Lib/Greeter.cs', ['Mini.Lib']],
      ['Lib/Helpers/Text.cs', ['Mini.Lib.Helpers']],
      ['Lib/Helpers/Other.cs', ['Mini.Lib.Helpers']],
      ['Other/Hidden.cs', ['Mini.Other']]
    ]),
    projects: new Map([
      ['App/App.csproj', ['..\\Lib\\Lib.csproj']],
      ['Lib/Lib.csproj', []],
      ['Other/Other.csproj', []]
    ])
  })
  const file = (path: string) => ({ kind: 'file', path, provenance: 'EXTRACTED' })

  test('maps a namespace to every file that declares it', () => {
    assert.deepEqual(resolver.resolveAll('Mini.Lib', 'App/Program.cs'), [file('Lib/Greeter.cs')])
    assert.deepEqual(resolver.resolveAll('Mini.Lib.Helpers', 'App/Program.cs'), [
      file('Lib/Helpers/Other.cs'),
      file('Lib/Helpers/Text.cs')
    ])
  })

  test('resolves a static using or alias target to the type file, else the namespace', () => {
    assert.deepEqual(resolver.resolveAll('Mini.Lib.Helpers.Text', 'App/Program.cs'), [file('Lib/Helpers/Text.cs')])
    assert.deepEqual(resolver.resolveAll('Mini.Lib.Greeter', 'App/Program.cs'), [file('Lib/Greeter.cs')])
    assert.deepEqual(resolver.resolveAll('Mini.Lib.Unnamed', 'App/Program.cs'), [file('Lib/Greeter.cs')])
  })

  test('only sees projects reachable through ProjectReference', () => {
    assert.deepEqual(resolver.resolveAll('Mini.Other', 'App/Program.cs'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(resolver.resolveAll('Mini.App', 'Lib/Greeter.cs'), [{ kind: 'unresolved', reason: 'not-found' }])
    assert.deepEqual(resolver.resolveAll('Mini.Other', 'Other/Hidden.cs'), [])
  })

  test('treats unknown namespaces as nuget externals', () => {
    assert.deepEqual(resolver.resolveAll('System.Linq', 'App/Program.cs'), [
      { kind: 'external', ecosystem: 'nuget', name: 'System.Linq' }
    ])
    assert.deepEqual(resolver.resolveAll('Newtonsoft.Json.JsonConvert', 'App/Program.cs'), [
      { kind: 'external', ecosystem: 'nuget', name: 'Newtonsoft.Json.JsonConvert' }
    ])
  })

  test('sees every file when there is no project file', () => {
    const bare = CSharpResolver.create({ namespaces: new Map([['a/A.cs', ['X']], ['b/B.cs', ['Y']]]), projects: new Map() })
    assert.deepEqual(bare.resolveAll('X', 'b/B.cs'), [file('a/A.cs')])
  })
})
