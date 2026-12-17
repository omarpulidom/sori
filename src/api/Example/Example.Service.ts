import { req } from '../req'
import { type Example, ExampleSchema } from './Example.Schemas'

export class ExampleService {
  static async get(signal?: AbortSignal): Promise<Example> {
    const data = await req
      .get('https://jsonplaceholder.typicode.com/todos/1', {
        signal,
      })
      .json()

    return ExampleSchema.parse(data)
  }
}
