import «tree-core.def»

set_option velvet.semantics.termination "total"

prove_correct columnsByDepth by
  velvet_vcgen [columnsByDepth] with finish

prove_correct parentOf by
  velvet_vcgen [parentOf] with finish

prove_correct pathToRoot by
  velvet_vcgen [pathToRoot, parentOf] with (expose_names; try finish)
  · simp
  · exact stepsLeft_lt (by simp_all) (by simp_all)
  · simp_all
  · intro t ht
    rcases (by simpa using ht : t = current ∨ t ∈ path) with rfl | ht
    · exact ⟨by rintro rfl; simp_all, by simp_all⟩
    · exact invariant_2 t (by simpa using ht)
  · simp
  · obtain rfl | ⟨k, hk⟩ : path = #[] ∨ ∃ k, path.size = k + 1 := by
      rcases h : path.size with _ | k <;> simp_all
    · simp_all
    · simp_all [Array.size_append]
  · intro k hk
    cases k with
    | zero => simp_all [Array.size_append]
    | succ k => simpa only [unshift_succ] using invariant_5 k (by simp at hk; omega)

prove_correct nextCardTitle by
  velvet_vcgen [nextCardTitle] with finish [String.empty_append]
